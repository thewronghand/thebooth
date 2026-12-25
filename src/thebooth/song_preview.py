"""편집기 미리보기에 쓰는 자막과 비주얼라이저 자료."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, TypedDict

from thebooth import (
    lyrics,
    models,
    song_notes,
    song_shade,
    song_timing,
    subtitles,
    video_options,
)
from thebooth.song import Countdown, TitleCard, require_source
from thebooth.tone import DARK, Shade, ToneChoice
from thebooth.video_options import VIDEO_FFMPEG_MISSING, Resolution, selected_background
from thebooth.visualizer.common import (
    LEVEL_RATE,
    SQUARE,
    SquareView,
    VisualizerStyle,
    WideView,
    needs_levels,
    slots,
    wide_box,
)

if TYPE_CHECKING:
    from thebooth.align import Alignment
    from thebooth.library import Library


class PreviewOptions(TypedDict, total=False):
    """`Library.preview_subtitles`에 이름으로 넘기는 값. 뜻과 기본값은 `PreviewScreen`과 같다."""

    ruby: bool | None
    title_card: TitleCard | None
    countdown: Countdown | None
    pitch_bars: bool | None
    box_tone: ToneChoice | None
    background: video_options.Background | None
    square_view: SquareView | None
    wide_view: WideView | None
    visualizer_style: VisualizerStyle


@dataclass(frozen=True)
class PreviewScreen:
    """미리보기로 그릴 화면 설정."""

    resolution: Resolution
    box: bool
    box_opacity: int
    ruby: bool | None = None
    title_card: TitleCard | None = None
    countdown: Countdown | None = None
    pitch_bars: bool | None = None
    box_tone: ToneChoice | None = None
    background: video_options.Background | None = None
    square_view: SquareView | None = None
    wide_view: WideView | None = None
    visualizer_style: VisualizerStyle = "smooth"


def _preview_shade(
    lib: Library,
    song_id: str,
    choice: ToneChoice | None,
    background: video_options.Background | None,
) -> Shade:
    if choice != "auto":
        return song_shade.choose_shade(choice, None, None)
    with lib.lock:
        song = lib.read(song_id)
        origin = require_source(song)
        chosen = selected_background(background, origin.video, song.background is not None)
        folder = lib.folder(song_id)
        path = folder / origin.filename if chosen == "source" else None
        if chosen == "image" and song.background is not None:
            path = folder / song.background.filename
    # 처음 재는 영상은 몇 초 걸리므로 잠금 밖에서 잰다.
    if path is None:
        return song_shade.choose_shade(choice, None, None)
    from thebooth import tools

    try:
        ffmpeg = tools.ffmpeg_path(lib.models_root)
    except models.ModelNotInstalledError as exc:
        raise ValueError(VIDEO_FFMPEG_MISSING) from exc
    return song_shade.choose_shade(choice, path, ffmpeg, still=chosen == "image")


def preview_subtitles(
    lib: Library, song_id: str, screen: PreviewScreen, draft: list[dict[str, Any]]
) -> tuple[str, int, list[dict[str, Any]]]:
    square, wide = slots(screen.square_view, screen.wide_view, screen.pitch_bars)
    drawn = square is not None or wide is not None
    shade = _preview_shade(lib, song_id, screen.box_tone, screen.background) if screen.box else DARK
    with lib.lock:
        song = lib.read(song_id)
        units: list[lyrics.LyricUnit]
        aligned: Alignment
        overrides: dict[int, list[tuple[float, float]]]
        problems: list[dict[str, Any]]
        scene = (
            song_notes.visualizer(lib, song, square, wide, levels_needed=False) if drawn else None
        )
        without_lyrics = screen.title_card is not None or scene is not None
        if not song.has_lyrics:
            if not without_lyrics:
                raise ValueError("미리보기할 가사가 없습니다.")
            units, aligned, overrides, problems = [], [], {}, []
        elif without_lyrics and lib.status(song)["alignment"] != "ready":
            units, aligned, overrides, problems = [], [], {}, []
        else:
            units, aligned = song_timing.timing_alignment(lib, song)
            overrides, problems = song_timing.subtitle_overrides(
                lib, song_id, units, aligned, draft
            )
        if any(problem["level"] == "error" for problem in problems):
            return "", 0, problems
        ass, overflow = subtitles.generate_with_warnings(
            units,
            aligned,
            resolution=screen.resolution,
            box=screen.box,
            box_opacity=screen.box_opacity,
            overrides=overrides,
            ruby=bool(screen.ruby),
            title=song.title,
            artist=song.artist,
            title_card=screen.title_card.seconds if screen.title_card else None,
            countdown=screen.countdown.min_gap if screen.countdown else None,
            visualizer=scene,
            shade=shade,
            theme=screen.visualizer_style,
        )
        return ass, overflow, problems


def visualizer_scene(
    lib: Library,
    song_id: str,
    *,
    square_view: SquareView | None = None,
    wide_view: WideView | None = None,
    box_tone: ToneChoice | None = None,
    background: video_options.Background | None = None,
) -> dict[str, Any]:
    """앱 화면이 비주얼라이저를 직접 그리는 데 쓰는 자료. 칸 자리는 자막 배치와 같은 값이다."""
    square, wide = slots(square_view, wide_view, None)
    shade = _preview_shade(lib, song_id, box_tone, background)
    with lib.lock:
        song = lib.read(song_id)
        notes = song_notes.saved_notes(lib, song)
        if notes is None:
            raise ValueError(song_notes.NO_NOTES)
    levels = song_notes.saved_levels(lib, song_id) if needs_levels(square, wide) else ()
    return {
        "notes": [[note.start, note.end, note.midi] for note in notes],
        "levels": list(levels),
        "level_rate": LEVEL_RATE,
        "shade": [list(change) for change in shade.changes],
        "boxes": {"square": list(SQUARE), "wide": list(wide_box(square is not None))},
    }
