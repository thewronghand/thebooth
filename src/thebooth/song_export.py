"""내보내기: 키마다 MP3·보컬·자막·MP4를, 곡마다 폰용 연습 파일을 만든다."""

from __future__ import annotations

from contextlib import AbstractContextManager, nullcontext
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any, TypedDict

from thebooth import (
    audio,
    cache,
    export_files,
    export_practice,
    keys,
    pipeline,
    song_notes,
    video,
    video_options,
)
from thebooth.audio import Audio
from thebooth.export_files import ExportResult
from thebooth.export_inputs import ExportInputs, load_sound, read_inputs
from thebooth.export_plan import (
    KEY_UNITS,
    PRACTICE_LABEL,
    Screen,
    boxed,
    has_keys,
    key_spans,
    subtitled,
)
from thebooth.export_prepare import VideoRenderer
from thebooth.prepared_job import PreparedJob
from thebooth.progress import JobCancelled, Progress, SpanProgress
from thebooth.song import ExportSettings, Song, Variant, require_source
from thebooth.stems import Stems
from thebooth.visualizer.common import Scene, VisualizerStyle, needs_levels, transpose
from thebooth.visualizer.levels import vocal_levels
from thebooth.visualizer.live import FrameRequest, FrameRequests

if TYPE_CHECKING:
    from thebooth.library import Library
    from thebooth.note import Note

VISUALIZER_NEEDS_APP = "비주얼라이저는 앱에서 내보낼 때만 그릴 수 있습니다."


class DrawingOptions(TypedDict, total=False):
    """`Library.export`에 이름으로 넘기는 값. 뜻과 기본값은 `Drawing`과 같다."""

    video_renderer: VideoRenderer | None
    live_frames: FrameRequests | None
    visualizer_style: VisualizerStyle


@dataclass(frozen=True)
class Drawing:
    """MP4 화면을 그리는 방법."""

    # 렌더 전체를 대신하는 함수(테스트)
    video_renderer: VideoRenderer | None = None
    # 앱이 그려 보내는 비주얼라이저 프레임을 받는 곳
    live_frames: FrameRequests | None = None
    visualizer_style: VisualizerStyle = "smooth"


@dataclass(frozen=True)
class _Export:
    """내보내기 한 건 동안 키마다 함께 쓰는 값."""

    lib: Library
    song: Song
    source: Path
    options: ExportSettings
    prepared: PreparedJob
    drawing: Drawing
    reporter: Progress
    mix: Audio
    stems: Stems
    guide_notes: list[Note] | None
    screen: Screen
    spans: dict[str, tuple[int, int]]


@dataclass(frozen=True)
class _Outputs:
    """내보내기 폴더에 넣은 파일. 실패·취소해도 여기까지 넣은 것은 알려 준다."""

    completed: list[dict[str, Any]] = field(default_factory=list)
    partial: dict[str, Path] = field(default_factory=dict)


@dataclass(frozen=True)
class _Key:
    """키 하나의 내보내기."""

    number: int
    label: str
    semitones: int
    # 진행에서 이 키가 시작하는 자리
    base: int
    targets: dict[str, Path]
    paths: dict[str, Path]
    partial: dict[str, Path]

    def publish(self, source: Path, kind: str, reporter: Progress) -> None:
        target = self.targets[kind]
        export_files.publish(source, target, reporter)
        self.paths[kind] = target
        self.partial[f"export_{self.number}_{kind}"] = target


def _screen(inputs: ExportInputs, prepared: PreparedJob, vocals: Audio) -> Screen:
    scene = None
    if inputs.bar_notes and prepared.visualizer:
        square, wide = prepared.visualizer
        levels = vocal_levels(vocals) if needs_levels(square, wide) else ()
        scene = Scene(inputs.bar_notes, square, wide, levels)
    return Screen(
        inputs.units, inputs.aligned, inputs.overrides, scene, inputs.practice_notes or []
    )


def _shifted_mix(job: _Export, semitones: int) -> Audio:
    """이 키의 반주(가이드를 켰으면 멜로디를 얹은 것)."""
    from thebooth import playback  # playback이 library를 가져오므로 여기서 가져온다

    mix, options = job.mix, job.options
    # 편집기 믹서에서 이 키로 곡 전체를 들어 봤다면 그 결과를 다시 쓴다
    # (키 변경이 내보내기에서 가장 오래 걸린다)
    reused = (
        playback.load_cached(job.lib, job.song, "mr", options.mr_method, semitones)
        if semitones
        else None
    )
    shifted = (
        reused
        if reused is not None and reused.shape == mix.shape
        else pipeline.mix_audio(mix, job.stems, semitones, options.mr_method)
    )
    del reused
    if job.guide_notes is not None:
        shifted = pipeline.add_guide(
            shifted, job.guide_notes, job.stems.vocals, semitones, options.guide_level_db
        )
    return shifted


def _write_vocals(job: _Export, key: _Key, tmp: Path) -> None:
    from thebooth import playback  # playback이 library를 가져오므로 여기서 가져온다

    vocal = tmp / "vocals.mp3"
    vocals, semitones = job.stems.vocals, key.semitones
    cached_vocals = (
        playback.load_cached(job.lib, job.song, "vocals", job.options.mr_method, semitones)
        if semitones
        else None
    )
    audio.write_mp3(
        vocal,
        cached_vocals
        if cached_vocals is not None and cached_vocals.shape == vocals.shape
        else audio.shift_key(vocals, semitones),
    )
    del cached_vocals
    job.reporter.check_cancelled()
    key.publish(vocal, "vocals", job.reporter)
    job.reporter.advance(key.base + job.spans["vocals"][1])


def _write_subtitles(job: _Export, key: _Key, ass: Path) -> None:
    options, song = job.options, job.song
    extras: video_options.SubtitleExtras = {}
    if options.ruby or options.title_card is not None or options.countdown is not None:
        extras = {
            "ruby": bool(options.ruby),
            "title": song.title,
            "artist": song.artist,
            "title_card": options.title_card.seconds if options.title_card else None,
            "countdown": options.countdown.min_gap if options.countdown else None,
        }
    pipeline.write_subtitles(
        ass,
        job.screen.units,
        job.screen.aligned,
        resolution=options.resolution,
        box=boxed(options, job.prepared.background),
        box_opacity=options.box_opacity,
        overrides=job.screen.overrides,
        visualizer=job.screen.scene,
        shade=job.prepared.shade,
        theme=job.drawing.visualizer_style,
        **extras,
    )
    job.reporter.check_cancelled()
    key.publish(ass, "ass", job.reporter)
    job.reporter.advance(key.base + job.spans["subtitles"][1])


def _live_layer(
    job: _Export, semitones: int, sound: Path
) -> AbstractContextManager[FrameRequest | None]:
    """앱이 그려 보낼 레이어 요청. 그릴 레이어가 없거나 렌더를 대신하면 None을 내는 빈 문맥."""
    drawing, scene = job.drawing, job.screen.scene
    if drawing.live_frames is None or drawing.video_renderer is not None or scene is None:
        return nullcontext()
    request = FrameRequest(
        notes=transpose(scene.notes, semitones),
        levels=scene.levels,
        shade=job.prepared.shade,
        square=scene.square,
        wide=scene.wide,
        style=drawing.visualizer_style,
        opacity=job.options.box_opacity,
        resolution=job.options.resolution,
        duration=video.audio_duration(sound, progress=job.reporter),
    )
    return drawing.live_frames.open(request)


def _write_mp4(job: _Export, key: _Key, tmp: Path, mr: Path) -> None:
    options, prepared, reporter = job.options, job.prepared, job.reporter
    ass = tmp / "subtitles.ass" if subtitled(options) else None
    if ass is not None:
        _write_subtitles(job, key, ass)
    reporter.message(f"{key.number}/{len(options.variants)} · {key.label} · MP4 렌더 중")
    mp4 = tmp / "video.mp4"
    start, end = job.spans["video"]
    with _live_layer(job, key.semitones, mr) as live:
        pipeline.render_video(
            ass,
            mr,
            mp4,
            prepared.ffmpeg,
            SpanProgress(reporter, key.base + start, end - start),
            job.drawing.video_renderer,
            background=prepared.background_image,
            source_video=job.source if prepared.background == "source" else None,
            resolution=options.resolution,
            live=live,
        )
    reporter.check_cancelled()
    key.publish(mp4, "mp4", reporter)


def _export_key(job: _Export, outputs: _Outputs, index: int, variant: Variant) -> None:
    options, reporter = job.options, job.reporter
    reporter.check_cancelled()
    label = export_files.key_label(variant)
    reporter.message(f"{index + 1}/{len(options.variants)} · {label} · 오디오 만드는 중")
    targets = export_files.available_paths(
        options.output_dir, options.file_name or job.song.title, variant
    )
    paths: dict[str, Path] = {}
    outputs.completed.append(
        {"key": variant.key, "gender": variant.gender, "label": label, "paths": paths}
    )
    semitones = keys.total_semitones(variant.gender, variant.key)
    key = _Key(index + 1, label, semitones, index * KEY_UNITS, targets, paths, outputs.partial)
    shifted = _shifted_mix(job, semitones)
    # 작업 파일(오디오·자막·ffmpeg 출력)은 보호 폴더(문서 등) 밖인 앱 캐시에서 만든다.
    # 내보내기 폴더에는 export_files.publish만 쓴다. 성공·실패·취소 모두 with를 나가며 지운다.
    # 작업 폴더의 입출력 실패는 줄인 문구로 바꾼다(캐시 경로·원문은 stderr에만).
    with export_files.work_errors(), export_files.workspace(job.lib.cache_root) as work:
        tmp = Path(work)
        mr = tmp / "audio.mp3"
        audio.write_mp3(mr, shifted)
        reporter.check_cancelled()
        if "mp3" in options.formats:
            key.publish(mr, "mp3", reporter)
        reporter.advance(key.base + job.spans["audio"][1])
        if options.save_vocals:
            _write_vocals(job, key, tmp)
        if "mp4" in options.formats:
            _write_mp4(job, key, tmp, mr)
    reporter.advance(key.base + KEY_UNITS)
    reporter.check_cancelled()


def _write_files(job: _Export) -> ExportResult:
    options, reporter = job.options, job.reporter
    outputs = _Outputs()
    variants = options.variants if has_keys(options) else []
    practice = "boothplay" in options.formats
    reporter.stage("export", (len(variants) + practice) * KEY_UNITS)
    try:
        for index, variant in enumerate(variants):
            _export_key(job, outputs, index, variant)
        if practice:
            reporter.message(f"{PRACTICE_LABEL} 만드는 중")
            path = export_practice.write(
                job.lib,
                job.song,
                options,
                job.prepared,
                job.screen,
                job.drawing.visualizer_style,
                SpanProgress(reporter, len(variants) * KEY_UNITS, KEY_UNITS),
            )
            outputs.completed.append({"label": PRACTICE_LABEL, "paths": {"boothplay": path}})
            outputs.partial[f"export_{len(outputs.completed)}_boothplay"] = path
            reporter.advance((len(variants) + 1) * KEY_UNITS)
            reporter.check_cancelled()
        return ExportResult(outputs.completed)
    except BaseException as exc:
        if isinstance(exc, JobCancelled):
            exc.partial = outputs.partial or None
        elif outputs.partial:
            exc.__dict__["_thebooth_partial"] = outputs.partial.copy()
        raise


def export(
    lib: Library,
    song_id: str,
    options: ExportSettings,
    prepared: PreparedJob,
    drawing: Drawing,
    reporter: Progress,
    guide_revision: int | None,
) -> ExportResult:
    """비주얼라이저 레이어는 앱이 그려 `live_frames`로 보낸 프레임을 받는다(`visualizer.live`).

    비주얼라이저를 고른 MP4는 `live_frames`가 있어야 한다(`video_renderer`가 렌더 전체를
    대신하는 테스트는 예외).
    """
    if (
        prepared.visualizer
        and "mp4" in options.formats
        and drawing.live_frames is None
        and drawing.video_renderer is None
    ):
        raise ValueError(VISUALIZER_NEEDS_APP)
    reporter.check_cancelled()
    lib.recheck(prepared)
    with lib.lock:
        song = lib.read(song_id)
        source = lib.folder(song_id) / require_source(song).filename
    source_stat = source.stat()
    if cache.file_sha256(source) != require_source(song).sha256:
        raise ValueError("보관된 원곡이 변경되었습니다.")
    export_files.cleanup(options.output_dir)
    export_files.cleanup(export_files.work_root(lib.cache_root))
    inputs = read_inputs(lib, song_id, options, prepared, guide_revision)
    song = inputs.song
    mix, stems = load_sound(lib, song, source, (source_stat.st_size, source_stat.st_mtime_ns))
    screen = _screen(inputs, prepared, stems.vocals)
    guide_notes = None
    if options.guide:
        guide_notes = song_notes.saved_notes(lib, song)
        if guide_notes is None:
            raise ValueError("음표 결과를 읽을 수 없습니다. 먼저 만들기를 하세요.")
    return _write_files(
        _Export(
            lib,
            song,
            source,
            options,
            prepared,
            drawing,
            reporter,
            mix,
            stems,
            guide_notes,
            screen,
            key_spans(options),
        )
    )
