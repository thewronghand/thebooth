"""편집기 미리보기에 쓰는 자막과 비주얼라이저 자료."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, NamedTuple

from thebooth import (
    cache,
    lyrics,
    models,
    slot_backdrop,
    song_notes,
    song_shade,
    song_timing,
    subtitles,
    video_options,
)
from thebooth.audio import SAMPLE_RATE
from thebooth.export_settings import Countdown, TitleCard
from thebooth.lyric_words import lyric_words
from thebooth.portrait import covered_slots
from thebooth.screen_layout import (
    FULL,
    PORTRAIT,
    AnyLayout,
    MediaSlot,
    OutlineArea,
    ScreenLayout,
    choose_layout,
    is_portrait,
)
from thebooth.song import Song, require_source, subtitle_extras
from thebooth.subtitle_look import SubtitleLook
from thebooth.subtitles.area import lyrics_area
from thebooth.timing_batch import TimingProblem, TimingUpdate
from thebooth.tone import DARK, Shade, ToneChoice
from thebooth.upright_video import UPRIGHT_FRAME, VideoFrame
from thebooth.video_options import VIDEO_FFMPEG_MISSING, Resolution, selected_background
from thebooth.visualizer.common import (
    NO_SMALL_VIEWS,
    LyricWord,
    SlotSources,
    SmallViews,
    SquareView,
    VisualizerStyle,
    WideView,
    drawn_in_dots,
    slots,
    tracker_slots,
    uses_small_boxes,
)
from thebooth.visualizer.payload import (
    PreviewAreas,
    SceneLayout,
    VisualizerScene,
    layout_payload,
    media_boxes,
    picture_areas,
    scene_payload,
    slot_boxes,
    tracker_boxes,
)

if TYPE_CHECKING:
    from thebooth.align import Alignment
    from thebooth.library import Library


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
    dots: bool | None = None
    layout: AnyLayout | None = None
    second_view: SquareView | None = None
    lyric_scale: int | None = None
    small_views: SmallViews = NO_SMALL_VIEWS
    outlines_off: tuple[OutlineArea, ...] = ()
    # 세로 화면에서 사진이나 영상을 넣은 칸
    media_slots: tuple[MediaSlot, ...] = ()
    lyrics: bool = True


class SubtitlePreview(NamedTuple):
    """편집 중인 타이밍까지 넣은 자막. words는 가사를 그리는 비주얼라이저가 있을 때만 있다."""

    ass: str
    overflow: int
    problems: list[TimingProblem]
    words: tuple[LyricWord, ...] | None = None
    # 타이밍 문제로 자막을 만들지 못했으면 없다
    areas: PreviewAreas | None = None


@dataclass(frozen=True)
class SceneChoice:
    """비주얼라이저를 직접 그릴 앱 화면이 고른 것."""

    square_view: SquareView | None = None
    wide_view: WideView | None = None
    box_tone: ToneChoice | None = None
    background: video_options.Background | None = None
    layout: AnyLayout | None = None
    second_view: SquareView | None = None
    small_views: SmallViews = NO_SMALL_VIEWS
    sources: SlotSources = SlotSources()


def _layout(lib: Library, song_id: str, screen: PreviewScreen | SceneChoice) -> ScreenLayout:
    if screen.layout is None:
        return FULL
    with lib.lock:
        song = lib.read(song_id)
    video = song.source is not None and song.source.video
    return choose_layout(
        screen.layout,
        selected_background(screen.background, video, song.background is not None),
        small=uses_small_boxes(screen.small_views),
    )


def _duration(lib: Library, song_id: str) -> float | None:
    """내보낼 영상의 길이. 분리 결과가 없으면 아직 모른다."""
    stems = cache.stem_headers(lib.folder(song_id) / "stems")
    return stems[0][0][-1] / SAMPLE_RATE if stems is not None else None


def _preview_shade(
    lib: Library,
    song_id: str,
    choice: ToneChoice | None,
    background: video_options.Background | None,
    layout: ScreenLayout,
) -> Shade:
    if choice != "auto" or layout.split is not None:
        return song_shade.choose_shade(choice, None, None, layout=layout)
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
    lib: Library, song_id: str, screen: PreviewScreen, draft: list[TimingUpdate]
) -> SubtitlePreview:
    layout = _layout(lib, song_id, screen)
    chosen = slots(
        screen.square_view,
        screen.wide_view,
        screen.pitch_bars,
        screen.second_view,
        layout,
        screen.small_views,
    )
    shade = (
        _preview_shade(lib, song_id, screen.box_tone, screen.background, layout)
        if screen.box or layout.split is not None
        else DARK
    )
    with lib.lock:
        song = lib.read(song_id)
        units: list[lyrics.LyricUnit]
        aligned: Alignment
        overrides: dict[int, list[tuple[float, float]]]
        problems: list[TimingProblem]
        scene = (
            song_notes.visualizer(lib, song, chosen, layout, levels_needed=False)
            if chosen.used
            else None
        )
        without_lyrics = (
            screen.title_card is not None or scene is not None or layout.split is not None
        )
        if not song.has_lyrics or not screen.lyrics:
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
            return SubtitlePreview("", 0, problems)
        look = SubtitleLook(
            resolution=screen.resolution,
            box=screen.box,
            box_opacity=screen.box_opacity,
            shade=shade,
            theme=screen.visualizer_style,
            dots=drawn_in_dots(screen.visualizer_style, screen.dots),
            extras=subtitle_extras(song, screen.ruby, screen.title_card, screen.countdown),
            layout=layout,
            lyric_scale=screen.lyric_scale or 100,
            outlines_off=screen.outlines_off,
            media_slots=covered_slots(screen.media_slots, chosen if scene is not None else None),
            duration=_duration(lib, song_id),
        )
        ass, overflow = subtitles.generate_with_warnings(
            units, aligned, look, overrides=overrides, visualizer=scene
        )
        ruby = look.extras.ruby and any(unit.ruby for unit in units)
        areas: PreviewAreas = {
            "lyrics": lyrics_area(look, scene, ruby),
            "pictures": picture_areas(layout),
            "slots": slot_boxes(layout, chosen.square is not None),
        }
        words = lyric_words(units, aligned, overrides) if chosen.needs_words else None
        return SubtitlePreview(ass, overflow, problems, words, areas)


def preview_layout(lib: Library, song_id: str, screen: PreviewScreen) -> SceneLayout | None:
    """미리보기가 실제로 그리는 레이아웃. 전체 배경이면 None."""
    layout = _layout(lib, song_id, screen)
    if layout.split is None:
        return None
    return layout_payload(
        layout.split,
        _preview_shade(lib, song_id, screen.box_tone, screen.background, layout),
        media_boxes(layout, screen.media_slots),
    )


def preview_frame(screen: PreviewScreen) -> VideoFrame | None:
    """세로 화면을 MP4로 만들 때 남기는 자리와 놓는 자리. 가로 화면은 그대로 내보내므로 None."""
    return UPRIGHT_FRAME if is_portrait(screen.layout) else None


def _saved_words(lib: Library, song: Song) -> tuple[LyricWord, ...]:
    if not song.has_lyrics or lib.status(song)["alignment"] != "ready":
        return ()
    units, aligned = song_timing.timing_alignment(lib, song)
    overrides, _ = song_timing.subtitle_overrides(lib, song.id, units, aligned)
    return lyric_words(units, aligned, overrides)


def _ffmpeg(lib: Library) -> Path | None:
    from thebooth import tools

    try:
        return tools.ffmpeg_path(lib.models_root)
    except models.ModelNotInstalledError:
        return None


def visualizer_scene(lib: Library, song_id: str, choice: SceneChoice) -> VisualizerScene:
    """앱 화면이 비주얼라이저를 직접 그리는 데 쓰는 자료."""
    layout = _layout(lib, song_id, choice)
    chosen = slots(
        choice.square_view,
        choice.wide_view,
        None,
        choice.second_view,
        layout,
        choice.small_views,
        choice.sources,
    )
    shade = _preview_shade(lib, song_id, choice.box_tone, choice.background, layout)
    with lib.lock:
        song = lib.read(song_id)
        notes = song_notes.saved_notes(lib, song)
        if notes is None:
            raise ValueError(song_notes.NO_NOTES)
        words = _saved_words(lib, song) if chosen.needs_words else ()
        folder = lib.folder(song_id)
        upright = layout.size == PORTRAIT
        files = song.slot_media if upright else song.landscape_media
    levels = song_notes.saved_vocal_levels(lib, song_id) if chosen.needs_levels else ()
    scene = scene_payload(
        notes,
        levels,
        shade,
        square=chosen.square is not None,
        layout=layout,
        sound=song_notes.saved_sound(lib, song_id, chosen),
        words=words,
    )
    if files and tracker_slots(chosen):
        boxes = media_boxes(layout, files) if upright else tracker_boxes(layout)
        # 처음 재는 영상은 몇 초 걸리므로 잠금 밖에서 잰다.
        found = slot_backdrop.backdrops(folder, files, boxes, chosen, _ffmpeg(lib))
        if found:
            scene["backdrops"] = found
    return scene
