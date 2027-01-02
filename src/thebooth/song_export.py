"""내보내기: 키마다 MP3·자막·MP4를, 곡마다 폰용 연습 파일을 만든다."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import AbstractContextManager, contextmanager, nullcontext, suppress
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import (
    audio,
    cache,
    export_estimate,
    export_files,
    export_practice,
    keys,
    pipeline,
    slot_backdrop,
    song_notes,
    video,
    video_slots,
)
from thebooth.audio import Audio
from thebooth.export_estimate import Stopwatch
from thebooth.export_files import ExportedVariant, ExportResult
from thebooth.export_inputs import ExportInputs, load_sound, read_inputs
from thebooth.export_plan import (
    KEY_UNITS,
    PRACTICE_LABEL,
    Screen,
    has_keys,
    key_spans,
    subtitle_look,
    subtitled,
)
from thebooth.export_settings import ExportSettings, Variant
from thebooth.lyric_words import lyric_words
from thebooth.make_options import VideoRenderer
from thebooth.prepared_job import PreparedJob
from thebooth.progress import Progress, SpanProgress
from thebooth.screen_layout import MediaSlot, OutlineArea, ScreenLayout
from thebooth.song import Song, require_source
from thebooth.stems import Stems
from thebooth.tracker_color import TrackerPaint
from thebooth.video_options import SlotLayer
from thebooth.video_screen import VideoScreen, video_screen
from thebooth.visualizer.common import (
    Scene,
    Slots,
    VisualizerStyle,
    drawn_in_dots,
    tracker_slots,
    transpose,
)
from thebooth.visualizer.levels import vocal_levels
from thebooth.visualizer.live import FrameRequest, FrameRequests
from thebooth.visualizer.payload import media_boxes, tracker_boxes
from thebooth.visualizer.sound import (
    SoundNeed,
    measure_sound,
    sound_needs,
    sound_payload,
    transpose_tones,
)

if TYPE_CHECKING:
    from thebooth.library import Library
    from thebooth.note import Note

VISUALIZER_NEEDS_APP = "비주얼라이저는 앱에서 내보낼 때만 그릴 수 있습니다."


@dataclass(frozen=True)
class Drawing:
    """MP4 화면을 그리는 방법."""

    # 렌더 전체를 대신하는 함수(테스트)
    video_renderer: VideoRenderer | None = None
    # 앱이 그려 보내는 비주얼라이저 프레임을 받는 곳
    live_frames: FrameRequests | None = None
    visualizer_style: VisualizerStyle = "smooth"


DEFAULT_DRAWING = Drawing()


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
    stems: Stems
    guide_notes: list[Note] | None
    screen: Screen
    # MP4로 그리는 화면
    video: VideoScreen
    spans: dict[str, tuple[int, int]]
    watch: Stopwatch
    # MP4의 칸에 넣을 파일을 칸 크기로 만들어 둔 것
    layers: dict[MediaSlot, SlotLayer] = field(default_factory=dict)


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

    def publish(self, source: Path, kind: str, reporter: Progress) -> None:
        target = self.targets[kind]
        export_files.publish(source, target, reporter)
        self.paths[kind] = target
        reporter.saved(f"export_{self.number}_{kind}", target)


def _trackers(prepared: PreparedJob, folder: Path) -> tuple[TrackerPaint, TrackerPaint]:
    """가로와 세로 화면의 트래커를 칠할 색. 뒤에 깐 파일은 편집기에서 잰 값이 있으면 그것을 쓴다."""
    ffmpeg, portrait = prepared.ffmpeg, prepared.portrait
    landscape = TrackerPaint(
        prepared.colors,
        slot_backdrop.backdrops(
            folder,
            prepared.backdrops,
            tracker_boxes(prepared.layout),
            prepared.visualizer,
            ffmpeg,
        ),
    )
    if portrait is None:
        return landscape, TrackerPaint()
    boxes = media_boxes(portrait.layout, portrait.media)
    measured = slot_backdrop.backdrops(folder, portrait.media, boxes, portrait.visualizer, ffmpeg)
    return landscape, TrackerPaint(portrait.colors, measured)


def _screen(inputs: ExportInputs, prepared: PreparedJob, stems: Stems, folder: Path) -> Screen:
    """`stems`는 원곡과 길이가 같다."""
    vocals, portrait = stems.vocals, prepared.portrait
    chosen = [prepared.visualizer, portrait.visualizer if portrait is not None else None]
    used = [slots for slots in chosen if inputs.bar_notes and slots]
    needs = frozenset[SoundNeed]().union(*map(sound_needs, used))
    # 가로와 세로 화면이 같은 소리를 그려도 한 번만 잰다.
    measured = measure_sound(vocals, stems.accompaniment, needs) if needs else {}
    levels = vocal_levels(vocals) if any(slots.needs_levels for slots in used) else ()
    landscape, upright = _trackers(prepared, folder)

    def scene(
        slots: Slots | None,
        layout: ScreenLayout,
        outlines_off: tuple[OutlineArea, ...],
        trackers: TrackerPaint,
    ) -> Scene | None:
        if not inputs.bar_notes or not slots:
            return None
        return Scene(
            inputs.bar_notes,
            slots.square,
            slots.wide,
            levels if slots.needs_levels else (),
            slots.second,
            layout,
            slots.small,
            sound_payload(measured, sound_needs(slots)),
            slots.sources,
            lyric_words(inputs.units, inputs.aligned, inputs.overrides)
            if slots.needs_words
            else (),
            outlines_off,
            trackers,
        )

    return Screen(
        inputs.units,
        inputs.aligned,
        inputs.overrides,
        scene(prepared.visualizer, prepared.layout, prepared.outlines_off, landscape),
        inputs.practice_notes or [],
        vocals.shape[-1] / audio.SAMPLE_RATE,
        scene(portrait.visualizer, portrait.layout, portrait.outlines_off, upright)
        if portrait is not None
        else None,
    )


def _key_sound(job: _Export, semitones: int) -> tuple[Audio, export_estimate.SoundKind]:
    """이 키로 내보낼 소리(가이드를 켰으면 멜로디를 얹은 것)와, 만든 방법."""
    from thebooth import playback  # playback이 library를 가져오므로 여기서 가져온다

    stems, options = job.stems, job.options
    # 편집기 믹서에서 이 키로 곡 전체를 들어 봤다면 그 결과를 다시 쓴다
    # (키 변경이 내보내기에서 가장 오래 걸린다). 더한 소리는 믹서가 만들어 두지 않는다.
    reused = (
        playback.load_cached(job.lib, job.song, options.tracks[0], "stems", semitones)
        if semitones and len(options.tracks) == 1
        else None
    )
    cached = reused is not None and reused.shape == stems.vocals.shape
    shifted = (
        reused
        if reused is not None and cached
        else pipeline.mix_audio(stems.accompaniment, stems, semitones, "stems", options.tracks)
    )
    del reused
    if job.guide_notes is not None:
        shifted = pipeline.add_guide(
            shifted, job.guide_notes, stems.vocals, semitones, options.guide_level_db
        )
    return shifted, export_estimate.sound_kind(semitones, cached=cached)


def _write_subtitles(job: _Export, key: _Key, ass: Path) -> None:
    landscape = subtitle_look(
        job.song, job.options, job.prepared, job.drawing.visualizer_style, job.screen.duration
    )
    pipeline.write_subtitles(
        ass,
        job.screen.units,
        job.screen.aligned,
        job.video.look(landscape, job.screen),
        overrides=job.screen.overrides,
        visualizer=job.video.scene(job.screen),
    )
    job.reporter.check_cancelled()
    key.publish(ass, "ass", job.reporter)
    job.reporter.advance(key.base + job.spans["subtitles"][1])


def _live_layer(
    job: _Export, semitones: int, sound: Path
) -> AbstractContextManager[FrameRequest | None]:
    """앱이 그려 보낼 레이어 요청. 그릴 레이어가 없거나 렌더를 대신하면 None을 내는 빈 문맥."""
    drawing, scene = job.drawing, job.video.scene(job.screen)
    if drawing.live_frames is None or drawing.video_renderer is not None or scene is None:
        return nullcontext()
    backed = {slot: job.layers[slot] for slot in tracker_slots(scene.slots) if slot in job.layers}
    request = FrameRequest(
        replace(
            scene,
            notes=transpose(scene.notes, semitones),
            sound=transpose_tones(scene.sound, semitones),
            trackers=replace(
                scene.trackers, loops={slot: layer.seconds for slot, layer in backed.items()}
            ),
        ),
        shade=job.video.shade,
        style=drawing.visualizer_style,
        dots=drawn_in_dots(drawing.visualizer_style, job.options.screen_dots),
        opacity=job.options.box_opacity,
        resolution=job.options.resolution,
        duration=video.audio_duration(sound, progress=job.reporter),
    )
    return drawing.live_frames.open(request)


def _write_mp4(job: _Export, key: _Key, tmp: Path, sound: Path) -> None:
    options, prepared, reporter = job.options, job.prepared, job.reporter
    ass = tmp / "subtitles.ass" if subtitled(options, job.video.layout) else None
    if ass is not None:
        _write_subtitles(job, key, ass)
    reporter.message(f"{key.number}/{len(options.variants)} · {key.label} · MP4 렌더 중")
    mp4 = tmp / "video.mp4"
    start, end = job.spans["video"]
    with _live_layer(job, key.semitones, sound) as live:
        pipeline.render_video(
            ass,
            sound,
            mp4,
            prepared.ffmpeg,
            SpanProgress(reporter, key.base + start, end - start),
            job.drawing.video_renderer,
            backdrop=job.video.backdrop(
                options.resolution,
                job.drawing.visualizer_style,
                image=prepared.background_image,
                source_video=job.source if prepared.background == "source" else None,
                slots=tuple(job.layers.values()),
            ),
            live=live,
        )
    reporter.check_cancelled()
    key.publish(mp4, "mp4", reporter)


def _export_key(job: _Export, index: int, variant: Variant) -> ExportedVariant:
    options, reporter = job.options, job.reporter
    reporter.check_cancelled()
    label = export_files.key_label(variant)
    reporter.message(f"{index + 1}/{len(options.variants)} · {label} · 오디오 만드는 중")
    targets = export_files.available_paths(
        options.output_dir,
        options.file_name or job.song.title,
        variant,
        tracks=options.tracks,
        upright=job.prepared.upright_video,
    )
    paths: dict[str, Path] = {}
    semitones = keys.total_semitones(variant.gender, variant.key)
    key = _Key(index + 1, label, semitones, index * KEY_UNITS, targets, paths)
    shifted, sound_kind = _key_sound(job, semitones)
    # 작업 파일(오디오·자막·ffmpeg 출력)은 보호 폴더(문서 등) 밖인 앱 캐시에서 만든다.
    # 내보내기 폴더에는 export_files.publish만 쓴다. 성공·실패·취소 모두 with를 나가며 지운다.
    # 작업 폴더의 입출력 실패는 줄인 문구로 바꾼다(캐시 경로·원문은 stderr에만).
    with export_files.work_errors(), export_files.workspace(job.lib.cache_root) as work:
        tmp = Path(work)
        sound = tmp / "audio.mp3"
        audio.write_mp3(sound, shifted)
        reporter.check_cancelled()
        if "mp3" in options.formats:
            key.publish(sound, "mp3", reporter)
        reporter.advance(key.base + job.spans["audio"][1])
        job.watch.lap(sound_kind)
        if "mp4" in options.formats:
            _write_mp4(job, key, tmp, sound)
            job.watch.lap(export_estimate.video_kind(options, job.prepared))
    reporter.advance(key.base + KEY_UNITS)
    reporter.check_cancelled()
    return {"key": variant.key, "gender": variant.gender, "label": label, "paths": paths}


@contextmanager
def _with_layers(job: _Export) -> Iterator[_Export]:
    """칸에 넣을 파일을 한 번만 만들어 모든 키의 MP4에 쓴다."""
    prepared, screen = job.prepared, job.video
    if (
        not screen.files
        or "mp4" not in job.options.formats
        or job.drawing.video_renderer is not None
    ):
        yield job
        return
    assert prepared.ffmpeg is not None
    folder = job.lib.folder(job.song.id)
    files = {
        slot: video_slots.SlotFile(folder / media.filename, media.kind, screen.boxes[slot])
        for slot, media in screen.files.items()
    }
    with export_files.work_errors():
        workspace = export_files.workspace(job.lib.cache_root)
    with workspace as work:
        with export_files.work_errors():
            layers = video_slots.prepare(
                files,
                job.options.resolution,
                prepared.ffmpeg,
                Path(work),
                job.reporter,
            )
        videos = export_estimate.slot_videos(job.options, prepared)
        if videos:
            job.watch.lap("slot-video", runs=videos)
        else:
            job.watch.lap(export_estimate.prepare_kind(prepared), runs=0)
        yield replace(job, layers=layers)


def _write_files(job: _Export) -> ExportResult:
    options, reporter = job.options, job.reporter
    completed: list[ExportedVariant] = []
    variants = options.variants if has_keys(options) else []
    practice = "boothplay" in options.formats
    reporter.stage("export", (len(variants) + practice) * KEY_UNITS)
    for index, variant in enumerate(variants):
        completed.append(_export_key(job, index, variant))
    if practice:
        reporter.message(f"{PRACTICE_LABEL} 만드는 중")
        kind = export_estimate.practice_kind(job.lib, job.song, job.prepared)
        path = export_practice.write(
            job.lib,
            job.song,
            options,
            job.prepared,
            job.screen,
            job.drawing.visualizer_style,
            SpanProgress(reporter, len(variants) * KEY_UNITS, KEY_UNITS),
        )
        job.watch.lap(kind)
        completed.append({"label": PRACTICE_LABEL, "paths": {"boothplay": path}})
        reporter.saved(f"export_{len(completed)}_boothplay", path)
        reporter.advance((len(variants) + 1) * KEY_UNITS)
        reporter.check_cancelled()
    return ExportResult(completed)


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
    drawn = video_screen(prepared)
    if (
        "mp4" in options.formats
        and drawn.visualizer
        and drawn.visualizer.used
        and drawing.live_frames is None
        and drawing.video_renderer is None
    ):
        raise ValueError(VISUALIZER_NEEDS_APP)
    watch = Stopwatch()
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
    stems = load_sound(lib, song, source, (source_stat.st_size, source_stat.st_mtime_ns))
    screen = _screen(inputs, prepared, stems, lib.folder(song_id))
    guide_notes = None
    if options.guide:
        guide_notes = song_notes.saved_notes(lib, song)
        if guide_notes is None:
            raise ValueError("음표 결과를 읽을 수 없습니다. 먼저 만들기를 하세요.")
    watch.lap(export_estimate.prepare_kind(prepared))
    with _with_layers(
        _Export(
            lib=lib,
            song=song,
            source=source,
            options=options,
            prepared=prepared,
            drawing=drawing,
            reporter=reporter,
            stems=stems,
            guide_notes=guide_notes,
            screen=screen,
            video=drawn,
            spans=key_spans(options, drawn.layout),
            watch=watch,
        )
    ) as job:
        result = _write_files(job)
    # 비율을 적지 못해도 만든 파일은 그대로다
    with suppress(OSError):
        export_estimate.record(lib.export_rates_path, watch.rates(screen.duration))
    return result
