"""내보내기를 줄 세우기 전에 필요한 결과·파일·도구를 확인한다."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import models, song_notes, song_shade, tools, video_options
from thebooth.export_plan import PRACTICE_LABEL, boxed, shows_screen, subtitled
from thebooth.export_settings import ExportSettings
from thebooth.make_options import VideoRenderer
from thebooth.portrait import portrait_screen
from thebooth.prepared_job import SLOT_FILE_CHANGED, SLOT_FILE_MISSING, PreparedJob
from thebooth.screen_layout import ScreenLayout, choose_layout
from thebooth.slot_media import SlotFiles
from thebooth.song import Song, require_source
from thebooth.song_notes import NOTE_EDITS
from thebooth.video_options import (
    VIDEO_FFMPEG_MISSING,
    VIDEO_UNREADABLE,
    Orientation,
    selected_background,
    validate_background,
    validate_video,
)
from thebooth.visualizer.common import (
    Slots,
    SlotSources,
    slots,
    tracker_slots,
    uses_small_boxes,
)

if TYPE_CHECKING:
    from thebooth.library import Library


def _lyrics_files(
    lib: Library, song: Song, options: ExportSettings, *, aligned: bool
) -> list[Path]:
    folder = lib.folder(song.id)
    if not song.has_lyrics or not aligned:
        subject = "MP4는" if "mp4" in options.formats else f"{PRACTICE_LABEL}은"
        raise ValueError(f"{subject} 가사를 추가하고 먼저 만들기를 하세요.")
    try:
        lib._load_lyrics(song)
    except OSError as exc:
        raise ValueError("가사 파일을 확인할 수 없습니다. 먼저 만들기를 하세요.") from exc
    files = [folder / "lyrics" / "lyrics.txt", folder / "alignment.json"]
    if song.has_lyrics_extra:
        files.append(folder / "lyrics" / "lyrics-extra.txt")
    return files


def _notes_files(folder: Path) -> list[Path]:
    edits = folder / NOTE_EDITS
    return [folder / "notes.json", *([edits] if edits.is_file() else [])]


def _checked_image_mtime(image: Path) -> int:
    validate_background(image)
    try:
        return image.stat().st_mtime_ns
    except OSError as exc:
        raise ValueError("배경 이미지 파일이 없습니다.") from exc


def _slot_files(folder: Path, *screens: SlotFiles) -> tuple[tuple[Path, int], ...]:
    """화면에 쓸 칸의 사진·영상과 그 수정 시각."""
    # 가로와 세로에 같은 파일을 넣었으면 이름이 같다.
    names = dict.fromkeys(media.filename for files in screens for media in files.values())
    paths = [folder / name for name in names]
    try:
        return tuple((path, path.stat().st_mtime_ns) for path in paths)
    except OSError as exc:
        raise ValueError(SLOT_FILE_MISSING) from exc


def _checked_ffmpeg(
    lib: Library,
    options: ExportSettings,
    chosen: video_options.Background | None,
    layout: ScreenLayout,
    *,
    renders: bool,
) -> tuple[Path | None, tuple[tuple[Path, int], ...]]:
    """쓸 ffmpeg와, 시작할 때 다시 확인할 그 파일 크기."""
    ffmpeg = None
    if chosen == "source":
        try:
            ffmpeg = tools.ffmpeg_path(lib.models_root)
        except models.ModelNotInstalledError as exc:
            raise ValueError(VIDEO_FFMPEG_MISSING) from exc
    if not renders and "boothplay" not in options.formats:
        return ffmpeg, ()
    if ffmpeg is None:
        ffmpeg = tools.ffmpeg_path(lib.models_root)
    try:
        if renders and subtitled(options, layout):
            tools.check_ass(ffmpeg)
        return ffmpeg, ((ffmpeg, ffmpeg.stat().st_size),)
    except OSError as exc:
        raise ValueError("준비된 ffmpeg를 확인할 수 없습니다.") from exc


def _views(
    lib: Library, song: Song, options: ExportSettings, chosen: video_options.Background | None
) -> tuple[ScreenLayout, Slots]:
    """가로 화면의 칸과 칸마다 고른 비주얼라이저."""
    small_views = (options.third_view, options.fourth_view, options.fifth_view)
    # 음표가 없으면 비주얼라이저를 그리지 않으므로 작은 칸의 자리도 비워 두지 않는다.
    layout = choose_layout(
        options.layout,
        chosen,
        small=uses_small_boxes(small_views) and bool(song_notes.saved_notes(lib, song)),
    )
    shown = slots(
        options.square_view,
        options.wide_view,
        options.pitch_bars,
        options.second_view,
        layout,
        small_views,
        SlotSources.chosen(
            options.square_source,
            options.second_source,
            options.third_source,
            options.fourth_source,
            options.fifth_source,
        ),
    )
    return layout, shown


def _shows_landscape(options: ExportSettings, upright: bool) -> bool:
    """가로 화면을 그리는지. 폰용 연습 파일에는 두 방향의 화면이 다 있다."""
    return "boothplay" in options.formats or ("mp4" in options.formats and not upright)


def _collect(
    lib: Library, song: Song, options: ExportSettings, *, renders: bool, upright: bool
) -> tuple[Path, PreparedJob]:
    """원곡 경로와, 내보내기에 쓸 파일을 모은 준비물. 잠금 안에서 부른다."""
    folder = lib.folder(song.id)
    screen = shows_screen(options)
    chosen = (
        selected_background(
            options.background, require_source(song).video, song.background is not None
        )
        if screen
        else None
    )
    source = folder / require_source(song).filename
    try:
        source_stat = source.stat()
    except OSError as exc:
        raise ValueError("보관된 원곡이 없습니다. 먼저 만들기를 하세요.") from exc
    image = (
        folder / song.background.filename
        if chosen == "image" and song.background is not None
        else None
    )
    state = lib.status(song, check_audio=False)
    has_notes = state["notes"] == "ready"
    if state["separation"] != "ready" or (options.guide and not has_notes):
        raise ValueError("먼저 만들기를 하세요. 분리 또는 음표 결과가 없습니다.")
    if not options.output_dir.is_dir():
        raise ValueError("저장 폴더가 없습니다.")
    files = [source, folder / "stems" / "vocals.npy", folder / "stems" / "accompaniment.npy"]
    layout, shown = _views(lib, song, options, chosen)
    draw_bars = _shows_landscape(options, upright) and shown.used and has_notes
    portrait = (
        portrait_screen(options.portrait, chosen, song.slot_media, notes=has_notes)
        if upright or "boothplay" in options.formats
        else None
    )
    if options.guide or draw_bars or (portrait is not None and has_notes):
        files += _notes_files(folder)
    if screen and options.lyrics is not False:
        files += _lyrics_files(lib, song, options, aligned=state["alignment"] == "ready")
    image_mtime_ns = None
    if image is not None:
        image_mtime_ns = _checked_image_mtime(image)
        files.append(image)
    trackers = tracker_slots(shown) if draw_bars else ()
    backdrops: SlotFiles = {
        slot: song.landscape_media[slot] for slot in trackers if slot in song.landscape_media
    }
    slot_files = _slot_files(folder, backdrops, portrait.media if portrait is not None else {})
    files += [path for path, _ in slot_files]
    try:
        file_sizes = tuple((path, path.stat().st_size) for path in files)
    except OSError as exc:
        raise ValueError("준비된 파일을 확인할 수 없습니다. 먼저 만들기를 하세요.") from exc
    drawn = portrait.layout if upright and portrait is not None else layout
    ffmpeg, ffmpeg_size = _checked_ffmpeg(lib, options, chosen, drawn, renders=renders)
    return source, PreparedJob(
        file_sizes + ffmpeg_size,
        ffmpeg=ffmpeg,
        source_snapshot=(source, source_stat.st_size, source_stat.st_mtime_ns),
        background=chosen,
        background_image=image,
        background_mtime_ns=image_mtime_ns,
        visualizer=shown if draw_bars else None,
        layout=layout,
        outlines_off=tuple(options.outlines_off or ()),
        backdrops=backdrops,
        colors={slot: c for slot, c in (options.tracker_colors or {}).items() if slot in trackers},
        portrait=portrait,
        upright_video=upright,
        slot_files=slot_files,
    )


def _check_unchanged(lib: Library, song: Song, prepared: PreparedJob) -> None:
    """영상 검사와 밝기 재기는 잠금 밖에서 하므로, 그 사이 곡이 바뀌지 않았는지 본다."""
    with lib.lock:
        current = lib.read(song.id)
        if (
            require_source(current).filename != require_source(song).filename
            or require_source(current).sha256 != require_source(song).sha256
        ):
            raise ValueError("준비된 원곡이 변경되었습니다.")
        if prepared.background_image is not None and current.background != song.background:
            raise ValueError("준비된 배경 이미지가 변경되었습니다.")
        if (prepared.portrait is not None and current.slot_media != song.slot_media) or (
            prepared.backdrops and current.landscape_media != song.landscape_media
        ):
            raise ValueError(SLOT_FILE_CHANGED)
        lib.recheck(prepared)
        if (
            current.results != song.results
            or current.make_settings != song.make_settings
            or current.has_lyrics != song.has_lyrics
            or current.has_lyrics_extra != song.has_lyrics_extra
        ):
            raise ValueError("곡이 변경되었습니다. 먼저 만들기를 하세요.")


def sketch(
    lib: Library, song_id: str, options: ExportSettings, orientation: Orientation
) -> tuple[Song, PreparedJob]:
    """만들 파일을 정하는 데 필요한 것만 모은다. 배경 영상의 내용은 확인하지 않는다."""
    upright = "mp4" in options.formats and orientation == "portrait"
    with lib.lock:
        song = lib.read(song_id)
        _, prepared = _collect(lib, song, options, renders=False, upright=upright)
    return song, prepared


def prepare_export(
    lib: Library,
    song_id: str,
    options: ExportSettings,
    video_renderer: VideoRenderer | None,
    orientation: Orientation,
) -> PreparedJob:
    makes_video = "mp4" in options.formats
    upright = makes_video and orientation == "portrait"
    renders = makes_video and video_renderer is None
    with lib.lock:
        song = lib.read(song_id)
        source, prepared = _collect(lib, song, options, renders=renders, upright=upright)
    chosen = prepared.background
    if chosen == "source":
        assert prepared.ffmpeg is not None
        if not validate_video(source, prepared.ffmpeg):
            raise ValueError(VIDEO_UNREADABLE)
    layout = prepared.layout
    toned = options.lyrics is not False and boxed(options, chosen) or layout.split is not None
    if _shows_landscape(options, upright) and (prepared.visualizer is not None or toned):
        behind = source if chosen == "source" else prepared.background_image
        shade = song_shade.choose_shade(
            options.box_tone, behind, prepared.ffmpeg, still=chosen == "image", layout=layout
        )
        prepared = replace(prepared, shade=shade)
    _check_unchanged(lib, song, prepared)
    return prepared
