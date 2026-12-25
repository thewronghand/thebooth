"""폰용 연습 파일(.boothplay)을 만들어 내보내기 폴더에 넣는다."""

from __future__ import annotations

import uuid
from pathlib import Path
from typing import TYPE_CHECKING, Literal, get_args

from thebooth import (
    export_files,
    keys,
    phone_fonts,
    practice_file,
    preview_video,
    subtitles,
)
from thebooth.export_plan import Screen, boxed, subtitled
from thebooth.prepared_job import PreparedJob
from thebooth.progress import Progress, SpanProgress
from thebooth.song import ExportSettings, Song
from thebooth.visualizer.common import LEVEL_RATE, SQUARE, VisualizerStyle, wide_box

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
    song: Song, options: ExportSettings, prepared: PreparedJob, screen: Screen
) -> dict[VisualizerStyle, str]:
    texts: dict[VisualizerStyle, str] = {}
    if subtitled(options):
        for theme in get_args(VisualizerStyle):
            texts[theme], _ = subtitles.generate_with_warnings(
                screen.units,
                screen.aligned,
                resolution=options.resolution,
                box=boxed(options, prepared.background),
                box_opacity=options.box_opacity,
                overrides=screen.overrides,
                ruby=bool(options.ruby),
                title=song.title,
                artist=song.artist,
                title_card=options.title_card.seconds if options.title_card else None,
                countdown=options.countdown.min_gap if options.countdown else None,
                visualizer=screen.scene,
                shade=prepared.shade,
                faces=phone_fonts.faces(),
                theme=theme,
            )
    return texts


def _content(
    song: Song,
    options: ExportSettings,
    prepared: PreparedJob,
    screen: Screen,
    visualizer_style: VisualizerStyle,
    background: practice_file.Background,
) -> practice_file.Content:
    scene = screen.scene
    texts = _subtitles(song, options, prepared, screen)
    first = options.variants[0]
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
        background=background,
        visualizer=practice_file.Visualizer(
            square=scene.square,
            wide=scene.wide,
            style=visualizer_style,
            opacity=options.box_opacity,
            levels=scene.levels,
            level_rate=LEVEL_RATE,
            shade=prepared.shade.changes,
            boxes={"square": SQUARE, "wide": wide_box(scene.square is not None)},
        )
        if scene is not None
        else None,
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
    proxy = (
        prepared.background == "source"
        and preview_video.status(folder, lib.read(song.id)) != "ready"
    )
    spans = _spans(reporter, proxy=proxy)
    if proxy:
        with export_files.work_errors():
            preview_video.create(lib, song, spans["proxy"])
    content = _content(
        song, options, prepared, screen, visualizer_style, _background(folder, prepared)
    )
    with export_files.work_errors(), export_files.workspace(lib.cache_root) as work:
        tmp = Path(work)
        tracks = {}
        kinds: tuple[Literal["mr", "vocals"], ...] = ("mr", "vocals")
        for kind in kinds:
            reporter.check_cancelled()
            wav, gain = playback.track(lib, song, kind, options.mr_method)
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
