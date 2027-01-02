"""폰용 연습 파일(.boothplay)을 만들어 내보내기 폴더에 넣는다."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Literal, get_args

from thebooth import (
    export_files,
    keys,
    lyric_theme,
    phone_fonts,
    practice_file,
    preview_video,
    subtitles,
)
from thebooth.export_plan import Screen, portrait_look, subtitle_look, subtitled
from thebooth.export_settings import ExportSettings
from thebooth.prepared_job import PreparedJob
from thebooth.progress import Progress, SpanProgress
from thebooth.screen_layout import MediaSlot
from thebooth.slot_media import SlotFiles
from thebooth.song import Song
from thebooth.subtitle_look import SubtitleLook
from thebooth.tone import Shade
from thebooth.visualizer.common import LEVEL_RATE, Scene, VisualizerStyle
from thebooth.visualizer.payload import layout_payload, media_boxes, slot_boxes

if TYPE_CHECKING:
    from thebooth.library import Library

# 폰용 연습 파일 하나의 단계별 몫. 미리보기 영상은 아직 없을 때만 만든다.
PRACTICE_WEIGHTS = {"proxy": 700, "mr": 120, "vocals": 120, "pack": 60}


def _spans(reporter: Progress, *, proxy: bool) -> dict[str, SpanProgress]:
    steps = dict(PRACTICE_WEIGHTS)
    if not proxy:
        del steps["proxy"]
    reporter.stage("practice", sum(steps.values()))
    start = 0
    spans: dict[str, SpanProgress] = {}
    for step, weight in steps.items():
        spans[step] = SpanProgress(reporter, start, weight)
        start += weight
    return spans


def _background(folder: Path, prepared: PreparedJob) -> practice_file.Background:
    if prepared.background == "source":
        return practice_file.Background("video", folder / "preview" / "video.mp4")
    if prepared.background_image is not None:
        return practice_file.Background("image", prepared.background_image)
    return practice_file.Background("solid")


def _subtitles(
    screen: Screen, scene: Scene | None, look: Callable[[VisualizerStyle], SubtitleLook]
) -> dict[VisualizerStyle, str]:
    """기본 테마와, 기본 자막의 색만 바꿔서는 나오지 않는 테마의 자막. 나머지는 폰 앱이 바꾼다."""
    plain = look("smooth")
    texts: dict[VisualizerStyle, str] = {}
    for theme in get_args(VisualizerStyle):
        drawn = look(theme)
        if theme not in lyric_theme.LETTERED | {"smooth"} and drawn.dots == plain.dots:
            continue
        texts[theme], _ = subtitles.generate_with_warnings(
            screen.units,
            screen.aligned,
            drawn,
            overrides=screen.overrides,
            visualizer=scene,
            faces=phone_fonts.faces(),
        )
    return texts


def _visualizer(
    scene: Scene | None, shade: Shade, options: ExportSettings, style: VisualizerStyle
) -> practice_file.Visualizer | None:
    if scene is None:
        return None
    return practice_file.Visualizer(
        square=scene.square,
        wide=scene.wide,
        style=style,
        opacity=options.box_opacity,
        levels=scene.levels,
        level_rate=LEVEL_RATE,
        shade=shade.changes,
        boxes=slot_boxes(scene.layout, scene.square is not None),
        second=scene.second,
        small=scene.small,
        sound=scene.sound,
        sources=scene.sources,
        words=scene.words,
        outlines_off=scene.outlines_off,
        trackers=scene.trackers,
    )


def _slot_files(folder: Path, files: SlotFiles) -> dict[MediaSlot, practice_file.SlotFile]:
    return {
        slot: practice_file.SlotFile(media.kind, folder / media.filename)
        for slot, media in files.items()
    }


def _content(
    song: Song,
    options: ExportSettings,
    prepared: PreparedJob,
    screen: Screen,
    visualizer_style: VisualizerStyle,
    folder: Path,
) -> practice_file.Content:
    def look(theme: VisualizerStyle) -> SubtitleLook:
        return subtitle_look(song, options, prepared, theme, screen.duration)

    split = prepared.layout.split
    texts = _subtitles(screen, screen.scene, look) if subtitled(options, prepared.layout) else {}
    first = options.variants[0]
    upright = prepared.portrait
    portrait = None
    if upright is not None and upright.layout.split is not None:
        portrait = practice_file.Portrait(
            layout=layout_payload(
                upright.layout.split, upright.shade, media_boxes(upright.layout, upright.media)
            ),
            subtitles=_subtitles(
                screen,
                screen.portrait_scene,
                lambda theme: portrait_look(look(theme), upright, screen.portrait_scene),
            ),
            visualizer=_visualizer(screen.portrait_scene, upright.shade, options, visualizer_style),
            media=_slot_files(folder, upright.media),
        )
    return practice_file.Content(
        # 프로젝트 파일이 없는 이전 곡은 곡 번호에서 늘 같은 ID를 만든다.
        project_id=song.project.id
        if song.project is not None
        else uuid.uuid5(uuid.NAMESPACE_OID, f"thebooth:{song.id}").hex,
        title=song.title,
        artist=song.artist,
        semitones=keys.total_semitones(first.gender, first.key),
        guide=options.guide,
        guide_level_db=options.guide_level_db,
        resolution=options.resolution,
        notes=screen.notes,
        subtitles=texts.pop("smooth", None),
        theme_subtitles=texts,
        background=_background(folder, prepared),
        theme=options.screen_theme,
        dots=options.screen_dots,
        visualizer=_visualizer(screen.scene, prepared.shade, options, visualizer_style),
        layout=layout_payload(split, prepared.shade) if split is not None else None,
        portrait=portrait,
        media=_slot_files(folder, prepared.backdrops),
    )


def needs_proxy(lib: Library, song: Song, prepared: PreparedJob) -> bool:
    """배경으로 쓸 미리보기 영상이 아직 없어 먼저 만들어야 하는지."""
    return (
        prepared.background == "source"
        and preview_video.status(lib.folder(song.id), lib.read(song.id)) != "ready"
    )


def write(
    lib: Library,
    song: Song,
    options: ExportSettings,
    prepared: PreparedJob,
    screen: Screen,
    visualizer_style: VisualizerStyle,
    reporter: Progress,
) -> Path:
    from thebooth import playback  # playback이 library를 가져오므로 여기서 가져온다

    assert prepared.ffmpeg is not None
    folder = lib.folder(song.id)
    proxy = needs_proxy(lib, song, prepared)
    spans = _spans(reporter, proxy=proxy)
    if proxy:
        with export_files.work_errors():
            preview_video.create(lib, song, spans["proxy"])
    content = _content(song, options, prepared, screen, visualizer_style, folder)
    with export_files.work_errors(), export_files.workspace(lib.cache_root) as work:
        tmp = Path(work)
        tracks = {}
        kinds: tuple[Literal["mr", "vocals"], ...] = ("mr", "vocals")
        for kind in kinds:
            reporter.check_cancelled()
            wav, gain = playback.track(lib, song, kind, "stems")
            tracks[kind] = practice_file.encode(
                wav, gain, tmp / f"{kind}.m4a", prepared.ffmpeg, spans[kind]
            )
        bundle = tmp / f"practice{practice_file.SUFFIX}"
        practice_file.write(bundle, content, tracks["mr"], tracks["vocals"], reporter)
        reporter.check_cancelled()
        # 폰용 연습 파일은 키마다 만들지 않으므로 이름에 키를 붙이지 않는다.
        name = export_files.safe_title(options.file_name or song.title)
        target = export_files.numbered_path(options.output_dir, name, practice_file.SUFFIX)
        export_files.publish(bundle, target, reporter)
    return target
