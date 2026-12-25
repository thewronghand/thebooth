"""`make` 파이프라인: 읽기 → 분리 → MR·가이드 → 키 변경 → MP3."""

from __future__ import annotations

import hashlib
import json
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from thebooth import audio, cache, lyric_alignment, models
from thebooth.lyric_alignment import LyricLines
from thebooth.make_check import PreparedMake
from thebooth.make_check import validate_make as validate_make
from thebooth.make_options import (
    DEFAULT_MAKE,
    MakeOptions,
    PitchFactory,
    SeparatorFactory,
    SoundOptions,
    VideoRenderer,
)
from thebooth.model_memory import release_after
from thebooth.progress import JobCancelled, NullProgress, Progress
from thebooth.separators import separator_for
from thebooth.stems import MrMethod, Stems, make_mr
from thebooth.subtitle_look import DEFAULT_LOOK, SubtitleLook
from thebooth.video_options import (
    DEFAULT_BACKDROP,
    Backdrop,
    extract_video_audio,
    selected_background,
)

if TYPE_CHECKING:
    from thebooth.align import Alignment
    from thebooth.lyrics import LyricUnit
    from thebooth.melody import Note
    from thebooth.subtitles.compose import CharTimes
    from thebooth.video_command import LiveLayer
    from thebooth.visualizer import Scene

# 분리 처리(정규화·구간 나누기 등)처럼 결과가 달라지는 코드를 바꾸면 올린다 — 옛 캐시를 무효화
SEPARATION_CACHE_VERSION = 1


@dataclass(frozen=True)
class MakeResult:
    output: Path
    vocals_output: Path | None
    cache_hit: bool
    device: str | None  # 캐시 적중이면 분리를 안 했으므로 None
    guide: bool = False
    note_count: int = 0
    note_cache_hit: bool = False
    video_output: Path | None = None
    ass_output: Path | None = None
    alignment_cache_hit: bool = False
    ass_backup: Path | None = None
    subtitle_overflow_count: int = 0


@release_after
def separate_audio(
    mix: audio.Audio,
    model_id: str,
    models_root: Path,
    reporter: Progress,
    factory: SeparatorFactory | None = None,
) -> tuple[Stems, str]:
    loader = factory or (lambda: separator_for(model_id, models_root, progress=reporter))
    separator, device = loader()
    stems = separator(mix)
    del separator, loader  # 분리 모델을 다음 모델을 읽기 전에 놓는다.
    return stems, device


@release_after
def extract_notes(
    vocals: audio.Audio,
    name: Literal["fcpe", "rmvpe"],
    models_root: Path,
    reporter: Progress,
    factory: PitchFactory | None = None,
    checkpoint: Path | None = None,
) -> list[Note]:
    from thebooth import melody, pitch

    loader = factory or (
        lambda: pitch.extractor_for(name, models_root, progress=reporter, checkpoint=checkpoint)
    )
    extractor, _ = loader()
    return melody.to_notes(extractor(vocals))


def mix_audio(mix: audio.Audio, stems: Stems, semitones: int, method: MrMethod) -> audio.Audio:
    return audio.shift_key(make_mr(mix, stems, method), semitones)


def add_guide(
    mix: audio.Audio, notes: list[Note], vocals: audio.Audio, semitones: int, level_db: float
) -> audio.Audio:
    from thebooth import melody

    return mix + melody.guide_track(notes, vocals, semitones, level_db)


def write_subtitles(
    path: Path,
    units: list[LyricUnit],
    aligned: Alignment,
    look: SubtitleLook = DEFAULT_LOOK,
    *,
    overrides: CharTimes | None = None,
    visualizer: Scene | None = None,
) -> tuple[Path | None, int]:
    from thebooth import subtitles

    return subtitles.write(path, units, aligned, look, overrides=overrides, visualizer=visualizer)


def render_video(
    ass: Path | None,
    sound: Path,
    output: Path,
    ffmpeg: Path | None,
    reporter: Progress,
    renderer: VideoRenderer | None = None,
    *,
    backdrop: Backdrop = DEFAULT_BACKDROP,
    live: LiveLayer | None = None,
) -> None:
    """`renderer`를 주면(테스트) ffmpeg 렌더 전체를 대신하므로 `live`는 쓰지 않는다."""
    from thebooth import video

    if renderer is not None:
        reporter.stage("render")
        reporter.message(video.RENDER_MESSAGE)
        renderer(ass, sound, output)
    else:
        assert ffmpeg is not None
        video.render(ass, sound, output, ffmpeg, backdrop, progress=reporter, live=live)


@dataclass(frozen=True)
class _Work:
    """만들기 한 건 동안 단계마다 함께 쓰는 값."""

    input_path: Path
    output_path: Path
    semitones: int
    options: MakeOptions
    prepared: PreparedMake
    models_root: Path
    cache_root: Path
    reporter: Progress


@dataclass(frozen=True)
class _Guide:
    note_count: int = 0
    cache_hit: bool = False


@dataclass(frozen=True)
class _Video:
    cache_hit: bool = False
    ass_backup: Path | None = None
    overflow_count: int = 0


def _load_mix(work: _Work) -> tuple[audio.Audio, str]:
    """(원곡 소리, 캐시에 쓰는 입력 지문)"""
    prepared, reporter = work.prepared, work.reporter
    if prepared.source_video:
        assert prepared.source_ffmpeg is not None
        with tempfile.TemporaryDirectory(prefix="thebooth-source-") as folder:
            extracted = Path(folder) / "source-audio.wav"
            extract_video_audio(work.input_path, extracted, prepared.source_ffmpeg)
            reporter.check_cancelled()
            mix = audio.load_audio(extracted)
            # 영상 입력의 캐시는 실제 분리 입력(추출 음원) 기준 — 곡 보관함과 같은 규칙
            input_sha = cache.file_sha256(extracted)
    else:
        mix = audio.load_audio(work.input_path)
        input_sha = cache.file_sha256(work.input_path)
    if mix.shape[1] == 0:
        raise ValueError(f"오디오가 비어 있습니다: {work.input_path}")
    return mix, input_sha


def _melody_key(sound: SoundOptions) -> str:
    from thebooth import melody, pitch

    return f"{pitch.extractor_key(sound.pitch_extractor)}-v{melody.MELODY_CACHE_VERSION}"


def _with_guide(
    work: _Work,
    shifted: audio.Audio,
    vocals: audio.Audio,
    input_sha: str,
    key: str,
    melody_key: str,
) -> tuple[audio.Audio, _Guide]:
    sound, reporter = work.options.sound, work.reporter
    notes = cache.load_melody(work.cache_root, input_sha, key, melody_key)
    cache_hit = notes is not None
    if notes is None:
        reporter.stage("pitch")
        reporter.message(f"음높이 추출 중 ({sound.pitch_extractor})...")
        reporter.check_cancelled()
        notes = extract_notes(
            vocals,
            sound.pitch_extractor,
            work.models_root,
            reporter,
            work.options.factories.pitch,
            work.prepared.pitch_checkpoint,
        )
        cache.save_melody(work.cache_root, input_sha, key, melody_key, notes)
        reporter.check_cancelled()
    guided = add_guide(shifted, notes, vocals, work.semitones, sound.guide_level_db)
    return guided, _Guide(len(notes), cache_hit)


def _cached_alignment(
    work: _Work, vocals: audio.Audio, align_key: dict[str, str | int]
) -> Alignment | None:
    """지금 판정으로도 실패한 줄이 없는 캐시만 쓴다."""
    aligned = cache.load_alignment(work.cache_root, align_key, len(work.prepared.lines))
    if aligned is None:
        return None
    from thebooth import align, alignment_report, alignment_tidy

    mono = align._mono16(vocals)
    aligned, _ = alignment_tidy.tidy(aligned, mono)
    report = alignment_report.analyze(aligned, work.prepared.units, mono, cli=True)
    if report.failed_blocks or report.result == "failure":
        return None
    return aligned


def _align(
    work: _Work, vocals: audio.Audio, align_key: dict[str, str | int]
) -> tuple[Alignment, bool]:
    """(가사 시각, 캐시를 다시 썼는지)"""
    prepared, reporter = work.prepared, work.reporter
    aligned = _cached_alignment(work, vocals, align_key)
    if aligned is not None:
        return aligned, True
    reporter.message("가사 강제 정렬 중 (Whisper large-v3)...")
    reporter.check_cancelled()
    aligned, report = lyric_alignment.align_lyrics(
        vocals,
        LyricLines(prepared.lines, prepared.units, prepared.lyrics_lang),
        work.models_root,
        reporter,
        work.options.factories.aligner,
        prepared.align_checkpoint,
    )
    if report.result == "success":
        cache.save_alignment(work.cache_root, align_key, aligned)
    reporter.check_cancelled()
    return aligned, False


def _make_video(
    work: _Work, vocals: audio.Audio, input_sha: str, key: str, partial: dict[str, Path]
) -> _Video:
    video, prepared, reporter = work.options.video, work.prepared, work.reporter
    output, ass_output = video.output, video.ass_output
    if output is None or ass_output is None:
        return _Video()
    background = selected_background(
        video.chosen_background, prepared.source_video, video.background is not None
    )
    align_key = lyric_alignment.alignment_key(input_sha, key, prepared.lines, prepared.lyrics_lang)
    reporter.stage("align")
    aligned, cache_hit = _align(work, vocals, align_key)
    reporter.check_cancelled()
    reporter.stage("write")
    look = SubtitleLook(
        video.resolution,
        video.box if video.box is not None else background != "solid",
        video.box_opacity,
        extras=video.extras,
    )
    ass_backup, overflow_count = write_subtitles(ass_output, prepared.units, aligned, look)
    partial["ass_output"] = ass_output
    if ass_backup is not None:
        partial["ass_backup"] = ass_backup
    reporter.check_cancelled()
    render_video(
        ass_output,
        work.output_path,
        output,
        prepared.ffmpeg,
        reporter,
        work.options.video_renderer,
        backdrop=Backdrop(
            video.resolution,
            image=video.background if background == "image" else None,
            source_video=work.input_path if background == "source" else None,
        ),
    )
    partial["video_output"] = output
    reporter.check_cancelled()
    return _Video(cache_hit, ass_backup, overflow_count)


def _write_sound(
    work: _Work, shifted: audio.Audio, vocals: audio.Audio, partial: dict[str, Path]
) -> None:
    work.reporter.stage("write")
    work.reporter.check_cancelled()
    audio.write_mp3(work.output_path, shifted)
    partial["output"] = work.output_path
    vocals_output = work.options.vocals_output
    if vocals_output is not None:
        audio.write_mp3(vocals_output, audio.shift_key(vocals, work.semitones))
        partial["vocals_output"] = vocals_output
    work.reporter.check_cancelled()


def _run(work: _Work) -> MakeResult:
    options, reporter = work.options, work.reporter
    sound, video = options.sound, options.video
    key = _cache_key(sound.model_id, video_source=work.prepared.source_video)
    melody_key = _melody_key(sound) if sound.guide else None
    reporter.stage("load")
    reporter.check_cancelled()
    mix, input_sha = _load_mix(work)
    reporter.check_cancelled()

    stems = cache.load(work.cache_root, input_sha, key)
    if stems is not None and not (stems.vocals.shape == stems.accompaniment.shape == mix.shape):
        stems = None  # 디코더가 바뀌어 길이가 달라진 옛 캐시 — 다시 분리
    device: str | None = None
    cache_hit = stems is not None
    if stems is None:
        reporter.stage("separate")
        reporter.check_cancelled()
        stems, device = separate_audio(
            mix, sound.model_id, work.models_root, reporter, options.factories.separator
        )
        cache.save(work.cache_root, input_sha, key, stems)

    reporter.check_cancelled()
    shifted = mix_audio(mix, stems, work.semitones, sound.mr_method)
    guide = _Guide()
    if melody_key is not None:
        shifted, guide = _with_guide(work, shifted, stems.vocals, input_sha, key, melody_key)
    partial: dict[str, Path] = {}
    try:
        _write_sound(work, shifted, stems.vocals, partial)
        made = _make_video(work, stems.vocals, input_sha, key, partial)
    except BaseException as exc:
        if isinstance(exc, JobCancelled):
            exc.partial = partial or None
        elif partial:
            # 원래 예외 유형과 CLI 메시지는 유지하면서 작업에 완성된 경로를 전달한다.
            exc.__dict__["_thebooth_partial"] = partial.copy()
        raise
    return MakeResult(
        output=work.output_path,
        vocals_output=options.vocals_output,
        cache_hit=cache_hit,
        device=device,
        guide=sound.guide,
        note_count=guide.note_count,
        note_cache_hit=guide.cache_hit,
        video_output=video.output,
        ass_output=video.ass_output,
        alignment_cache_hit=made.cache_hit,
        ass_backup=made.ass_backup,
        subtitle_overflow_count=made.overflow_count,
    )


def make(
    input_path: Path,
    output_path: Path,
    semitones: int,
    options: MakeOptions = DEFAULT_MAKE,
    *,
    models_root: Path,
    cache_root: Path,
    progress: Progress | None = None,
    prepared: PreparedMake | None = None,
) -> MakeResult:
    reporter = progress if progress is not None else NullProgress()
    reporter.check_cancelled()
    if prepared is None:
        prepared = validate_make(
            input_path, output_path, semitones, options, models_root=models_root
        )
    return _run(
        _Work(
            input_path=input_path,
            output_path=output_path,
            semitones=semitones,
            options=options,
            prepared=prepared,
            models_root=models_root,
            cache_root=cache_root,
            reporter=reporter,
        )
    )


def _cache_key(model_id: str, *, video_source: bool = False) -> str:
    """모델·가중치·추론 설정(manifest)이나 분리 처리가 바뀌면 다른 캐시 칸을 쓰도록 한다."""
    spec = models.get_spec(model_id)
    material = "".join(sorted(f.sha256 for f in spec.files))
    if spec.config:  # 설정이 없는 모델(htdemucs)은 예전과 같은 키 — 기존 캐시 유지
        material += json.dumps(spec.config, sort_keys=True)
    digest = hashlib.sha256(material.encode()).hexdigest()[:12]
    key = f"{spec.id}-{digest}-v{SEPARATION_CACHE_VERSION}"
    return f"{key}-ffmpeg-audio-v1" if video_source else key
