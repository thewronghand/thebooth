"""내보내기: 키마다 MP3·보컬·자막·MP4를, 곡마다 폰용 연습 파일을 만든다."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import AbstractContextManager, contextmanager, nullcontext
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import (
    audio,
    cache,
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
from thebooth.lyric_words import lyric_words
from thebooth.make_options import VideoRenderer
from thebooth.prepared_job import PreparedJob
from thebooth.progress import Progress, SpanProgress
from thebooth.screen_layout import OutlineArea, ScreenLayout
from thebooth.song import ExportSettings, Song, Variant, require_source
from thebooth.stems import Stems
from thebooth.tracker_color import TrackerPaint, TrackerSlot
from thebooth.video_options import Backdrop, Inset, SlotLayer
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
from thebooth.visualizer.payload import PANEL_COLORS, media_boxes, tracker_boxes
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
    mix: Audio
    stems: Stems
    guide_notes: list[Note] | None
    screen: Screen
    spans: dict[str, tuple[int, int]]
    # MP4에서 트래커 뒤에 깔 파일을 칸 크기로 만들어 둔 것
    layers: dict[TrackerSlot, SlotLayer] = field(default_factory=dict)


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
    look = subtitle_look(
        job.song, job.options, job.prepared, job.drawing.visualizer_style, job.screen.duration
    )
    pipeline.write_subtitles(
        ass,
        job.screen.units,
        job.screen.aligned,
        look,
        overrides=job.screen.overrides,
        visualizer=job.screen.scene,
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
        replace(
            scene,
            notes=transpose(scene.notes, semitones),
            sound=transpose_tones(scene.sound, semitones),
            trackers=replace(
                scene.trackers, loops={slot: layer.seconds for slot, layer in job.layers.items()}
            ),
        ),
        shade=job.prepared.shade,
        style=drawing.visualizer_style,
        dots=drawn_in_dots(drawing.visualizer_style, job.options.screen_dots),
        opacity=job.options.box_opacity,
        resolution=job.options.resolution,
        duration=video.audio_duration(sound, progress=job.reporter),
    )
    return drawing.live_frames.open(request)


def _write_mp4(job: _Export, key: _Key, tmp: Path, mr: Path) -> None:
    options, prepared, reporter = job.options, job.prepared, job.reporter
    ass = tmp / "subtitles.ass" if subtitled(options, prepared.layout) else None
    if ass is not None:
        _write_subtitles(job, key, ass)
    reporter.message(f"{key.number}/{len(options.variants)} · {key.label} · MP4 렌더 중")
    mp4 = tmp / "video.mp4"
    start, end = job.spans["video"]
    split = prepared.layout.split
    inset = (
        Inset(
            split.picture,
            PANEL_COLORS[job.drawing.visualizer_style][prepared.shade.first],
            split.closeup,
            split.gray_contrast,
        )
        if split is not None and split.picture is not None
        else None
    )
    with _live_layer(job, key.semitones, mr) as live:
        pipeline.render_video(
            ass,
            mr,
            mp4,
            prepared.ffmpeg,
            SpanProgress(reporter, key.base + start, end - start),
            job.drawing.video_renderer,
            backdrop=Backdrop(
                options.resolution,
                image=prepared.background_image,
                source_video=job.source if prepared.background == "source" else None,
                inset=inset,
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
        options.output_dir, options.file_name or job.song.title, variant
    )
    paths: dict[str, Path] = {}
    semitones = keys.total_semitones(variant.gender, variant.key)
    key = _Key(index + 1, label, semitones, index * KEY_UNITS, targets, paths)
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
    return {"key": variant.key, "gender": variant.gender, "label": label, "paths": paths}


@contextmanager
def _with_layers(job: _Export) -> Iterator[_Export]:
    """트래커 뒤에 깔 파일을 한 번만 만들어 모든 키의 MP4에 쓴다."""
    prepared = job.prepared
    if (
        not prepared.backdrops
        or "mp4" not in job.options.formats
        or job.drawing.video_renderer is not None
    ):
        yield job
        return
    assert prepared.ffmpeg is not None
    folder, boxes = job.lib.folder(job.song.id), tracker_boxes(prepared.layout)
    files: dict[TrackerSlot, video_slots.SlotFile] = {}
    for slot in tracker_slots(prepared.visualizer):
        if (media := prepared.backdrops.get(slot)) is not None:
            path = folder / media.filename
            files[slot] = video_slots.SlotFile(path, media.kind, boxes[slot])
    with export_files.work_errors():
        workspace = export_files.workspace(job.lib.cache_root)
    with workspace as work:
        with export_files.work_errors():
            layers = video_slots.prepare(
                files, job.options.resolution, prepared.ffmpeg, Path(work), job.reporter
            )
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
        path = export_practice.write(
            job.lib,
            job.song,
            options,
            job.prepared,
            job.screen,
            job.drawing.visualizer_style,
            SpanProgress(reporter, len(variants) * KEY_UNITS, KEY_UNITS),
        )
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
    screen = _screen(inputs, prepared, stems, lib.folder(song_id))
    guide_notes = None
    if options.guide:
        guide_notes = song_notes.saved_notes(lib, song)
        if guide_notes is None:
            raise ValueError("음표 결과를 읽을 수 없습니다. 먼저 만들기를 하세요.")
    with _with_layers(
        _Export(
            lib=lib,
            song=song,
            source=source,
            options=options,
            prepared=prepared,
            drawing=drawing,
            reporter=reporter,
            mix=mix,
            stems=stems,
            guide_notes=guide_notes,
            screen=screen,
            spans=key_spans(options, prepared.layout),
        )
    ) as job:
        return _write_files(job)
