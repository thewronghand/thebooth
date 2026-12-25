"""`make` 파이프라인: 읽기 → 분리 → MR·가이드 → 키 변경 → MP3."""

from __future__ import annotations

import functools
import hashlib
import json
import tempfile
import warnings
from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass, replace
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal

from thebooth import audio, cache, models, tools
from thebooth.models import ModelNotInstalledError as ModelNotInstalledError
from thebooth.progress import ConsoleProgress, JobCancelled, NullProgress, Progress
from thebooth.stems import MrMethod, Stems, make_mr
from thebooth.tone import DARK, Shade
from thebooth.validation import option_value
from thebooth.video_options import (
    DEFAULT_RESOLUTION,
    VIDEO_FFMPEG_MISSING,
    Background,
    Resolution,
    SubtitleExtras,
    alpha,
    detect_video,
    dimensions,
    extract_video_audio,
    selected_background,
    validate_background,
    validate_image_content,
)

if TYPE_CHECKING:
    from thebooth.align import Aligner, Alignment, Mono16
    from thebooth.alignment_report import AlignmentReport
    from thebooth.lyrics import LyricUnit
    from thebooth.melody import Note
    from thebooth.pitch import PitchExtractor
    from thebooth.video import LiveLayer
    from thebooth.visualizer import Scene
    from thebooth.visualizer.common import VisualizerStyle

DEFAULT_MODEL_ID = "htdemucs"
GUIDE_LEVEL_MIN_DB = -30.0
GUIDE_LEVEL_MAX_DB = 6.0
GUIDE_LEVEL_DEFAULT_DB = -6.0
# 분리 처리(정규화·구간 나누기 등)처럼 결과가 달라지는 코드를 바꾸면 올린다 — 옛 캐시를 무효화
SEPARATION_CACHE_VERSION = 1
MAX_RESTARTS = 3
RESTART_LEAD = 0.5  # 다시 정렬할 때 줄 시작보다 앞에 남기는 소리(초)

# 테스트에서 실제 모델 대신 끼울 수 있도록 분리 함수를 주입 가능하게 둔다
Separator = Callable[[audio.Audio], Stems]


class PathConflictError(ValueError):
    pass


def validate_lyrics_language(language: str) -> str:
    """Whisper의 언어 코드와 이름을 검사하고 코드로 정규화한다."""
    from whisper.tokenizer import LANGUAGES, TO_LANGUAGE_CODE

    name = language.strip().lower()
    if name in LANGUAGES:
        return name
    if name in TO_LANGUAGE_CODE:
        return str(TO_LANGUAGE_CODE[name])
    raise ValueError(f"지원하지 않는 언어 코드: {option_value(language)}")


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


def _file_with_suffix(spec: models.ModelSpec, suffix: str) -> str:
    name = next((f.name for f in spec.files if f.name.endswith(suffix)), None)
    if name is None:
        raise ValueError(f"manifest의 '{spec.id}'에 {suffix} 파일이 없습니다")
    return name


def _reporter(progress: Progress | bool | None) -> Progress:
    if isinstance(progress, bool):
        return ConsoleProgress() if progress else NullProgress()
    return progress if progress is not None else NullProgress()


def demucs_separator(
    models_root: Path, progress: Progress | bool | None = None, model_id: str = DEFAULT_MODEL_ID
) -> tuple[Separator, str]:
    """manifest 경로에서 Demucs 분리기와 장치를 로드한다."""
    from thebooth.devices import select_device
    from thebooth.separate import load_model, separate

    reporter = _reporter(progress)
    reporter.check_cancelled()
    spec = models.require_installed(model_id, models_root)
    model = load_model(models.model_path(spec, models_root), _file_with_suffix(spec, ".yaml"))
    device = select_device()
    return (lambda mix: separate(mix, model, device, progress=reporter)), device


def roformer_separator(
    models_root: Path, model_id: str, progress: Progress | bool | None = None
) -> tuple[Separator, str]:
    """manifest 경로에서 RoFormer 분리기와 장치를 로드한다."""
    from thebooth.devices import select_device
    from thebooth.roformer import load_model, separate

    reporter = _reporter(progress)
    reporter.check_cancelled()
    spec = models.require_installed(model_id, models_root)
    device = select_device()
    checkpoint = models.model_path(spec, models_root) / _file_with_suffix(spec, ".ckpt")
    model = load_model(spec.config, checkpoint, device)
    return (lambda mix: separate(mix, model, spec.config, device, progress=reporter)), device


def separator_for(
    model_id: str, models_root: Path, *, progress: Progress | None = None
) -> tuple[Separator, str]:
    """manifest의 `arch`로 분리기를 고른다."""
    spec = models.get_spec(model_id)
    if spec.purpose != "vocal-separation":
        raise ValueError(f"보컬 분리 모델이 아닙니다: {model_id} ({spec.purpose})")
    arch = spec.arch
    if arch == "htdemucs":
        return demucs_separator(models_root, model_id=model_id, progress=progress)
    if arch == "mel-band-roformer":
        return roformer_separator(models_root, model_id, progress=progress)
    raise ValueError(f"지원하지 않는 모델 구조: {arch} ({model_id})")


@dataclass(frozen=True)
class PreparedMake:
    lyrics_lang: str
    lines: list[str]
    units: list[LyricUnit]
    ffmpeg: Path | None
    pitch_checkpoint: Path | None = None
    align_checkpoint: Path | None = None
    source_video: bool = False
    source_ffmpeg: Path | None = None


def _release_after[**P, R](stage: Callable[P, R]) -> Callable[P, R]:
    """모델을 쓰는 단계가 끝나면(실패해도) 그 모델의 메모리를 돌려준다.

    성공한 작업은 작업 끝에서 따로 비우지 않으므로 모델을 올리는 단계는 반드시 이것으로 감싼다.
    """

    @functools.wraps(stage)
    def wrapper(*args: P.args, **kwargs: P.kwargs) -> R:
        try:
            return stage(*args, **kwargs)
        finally:
            from thebooth.devices import release_memory

            release_memory()

    return wrapper


@_release_after
def separate_audio(
    mix: audio.Audio,
    model_id: str,
    models_root: Path,
    reporter: Progress,
    factory: Callable[[], tuple[Separator, str]] | None = None,
) -> tuple[Stems, str]:
    loader = factory or (lambda: separator_for(model_id, models_root, progress=reporter))
    separator, device = loader()
    stems = separator(mix)
    del separator, loader  # 분리 모델을 다음 모델을 읽기 전에 놓는다.
    return stems, device


@_release_after
def extract_notes(
    vocals: audio.Audio,
    name: Literal["fcpe", "rmvpe"],
    models_root: Path,
    reporter: Progress,
    factory: Callable[[], tuple[PitchExtractor, str]] | None = None,
    checkpoint: Path | None = None,
) -> list[Note]:
    from thebooth import melody, pitch

    loader = factory or (
        lambda: pitch.extractor_for(name, models_root, progress=reporter, checkpoint=checkpoint)
    )
    extractor, _ = loader()
    return melody.to_notes(extractor(vocals))


def alignment_key(
    input_sha: str, model_key: str, lines: list[str], language: str
) -> dict[str, str | int]:
    from thebooth import align

    return {
        "input_sha": input_sha,
        "model_key": model_key,
        "lyrics_sha": hashlib.sha256(
            json.dumps(lines, ensure_ascii=False).encode("utf-8")
        ).hexdigest(),
        "language": language,
        "alignment_model_sha": models.get_spec(align.MODEL_ID).files[0].sha256,
        "version": align.ALIGNMENT_CACHE_VERSION,
    }


def _run_aligner(
    aligner: Aligner, mono: Mono16, lines: list[str], language: str, counts: dict[str, int]
) -> Alignment:
    """정렬기의 경고를 콘솔에 내보내지 않고 종류별 건수만 counts에 더한다."""
    from thebooth import align

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            return aligner(mono, lines, language)
        finally:
            outer = align.warning_counts([str(w.message) for w in caught])
            inner = getattr(aligner, "warning_counts", {})
            for key in counts:
                counts[key] += outer[key] + inner.get(key, 0)


def _judge_alignment(
    raw: Alignment, units: list[LyricUnit], mono: Mono16, *, cli: bool
) -> tuple[Alignment, AlignmentReport]:
    from thebooth import alignment_report

    aligned, trims = alignment_report.tidy(raw, mono)
    report = alignment_report.analyze(aligned, units, mono, cli=cli)
    alignment_report.review_blocks(report, aligned, units, mono, trims)
    return aligned, report


def alignment_grade(report: AlignmentReport) -> tuple[int, int]:
    """클수록 나은 정렬. 판정이 같으면 실패한 줄이 적은 쪽이 낫다."""
    grades = ("failure", "rough", "partial", "success")
    result = "rough" if badly_aligned(report) and report.result == "partial" else report.result
    return grades.index(result), -len(report.failed_blocks)


def badly_aligned(report: AlignmentReport) -> bool:
    """정렬하지 못했거나 줄이 크게 어긋난 결과인지."""
    return report.result == "failure" or (
        report.result == "partial" and report.kind in {"many", "short"}
    )


def _restart_collapsed(
    raw: Alignment,
    aligned: Alignment,
    report: AlignmentReport,
    run: Callable[[Mono16, list[str]], Alignment],
    judge: Callable[[Alignment], tuple[Alignment, AlignmentReport]],
    mono: Mono16,
    lines: list[str],
    reporter: Progress,
) -> tuple[Alignment, AlignmentReport]:
    """줄이 뭉개지기 시작한 곳의 바로 앞 줄부터 끝까지 다시 정렬한다.

    stable-ts는 앞에서부터 차례로 맞추므로 한 번 밀리면 뒤 줄도 믿을 수 없다. 같은 소리와 가사도
    시작 위치를 옮기면 맞는 일이 많다. 판정이 나아졌거나, 판정이 같고 실패한 줄이나 뭉개진
    줄이 줄었을 때만 받아들인다. 아니면 더 뒤의 뭉개진 곳에서 다시 시도한다.
    """
    from thebooth import alignment_report

    restarts: list[dict[str, Any]] = []
    while report.result != "success" and len(restarts) < MAX_RESTARTS:
        collapsed = alignment_report.collapsed_lines(aligned)
        broken = set(collapsed)
        tried = restarts[-1]["line"] if restarts else -1
        line = next((i - 1 for i in collapsed if i - 1 > tried and i - 1 not in broken), None)
        if line is None:
            break
        before = max((word.end for row in aligned[:line] for word in row), default=0.0)
        start = max(aligned[line][0].start - RESTART_LEAD, before)
        restart: dict[str, Any] = {
            "line": line,
            "start": start,
            "before": len(collapsed),
            "after": None,
        }
        restarts.append(restart)
        reporter.check_cancelled()
        reporter.message(f"어긋난 가사 다시 정렬 중 ({line + 1}번째 줄부터)...")
        try:
            rest = run(mono[int(start * 16000) :], lines[line:])
        except ValueError:
            break
        if len(rest) != len(lines) - line:
            break
        candidate = raw[:line] + [
            [replace(word, start=word.start + start, end=word.end + start) for word in row]
            for row in rest
        ]
        new_aligned, new_report = judge(candidate)
        remaining = len(alignment_report.collapsed_lines(new_aligned))
        gain = alignment_grade(new_report)[0] - alignment_grade(report)[0]
        restart["after"] = remaining
        fewer = (len(new_report.failed_lines), remaining) < (
            len(report.failed_lines),
            len(collapsed),
        )
        restart["accepted"] = gain > 0 or (gain == 0 and fewer)
        if restart["accepted"]:
            raw, aligned, report = candidate, new_aligned, new_report
    report.restarts = restarts
    return aligned, report


@_release_after
def align_lyrics(
    vocals: audio.Audio,
    lines: list[str],
    language: str,
    models_root: Path,
    reporter: Progress,
    factory: Callable[[], tuple[Aligner, str]] | None = None,
    checkpoint: Path | None = None,
    *,
    units: list[LyricUnit],
    source: str = "cli",
) -> tuple[Alignment, AlignmentReport]:
    from thebooth import align, align_log, alignment_report

    mono = align._mono16(vocals)
    loader = factory or (
        lambda: align.aligner_for(models_root, progress=reporter, checkpoint=checkpoint)
    )
    aligner, device = loader()
    counts = align.warning_counts([])
    actual_count = 0
    aligned: Alignment | None = None
    try:
        aligned = _run_aligner(aligner, mono, lines, language, counts)
    except align.AlignmentResultInvalid as exc:
        actual_count = exc.actual
    if aligned is not None:
        actual_count = len(aligned)
    if aligned is None or actual_count != len(lines):
        report = alignment_report.AlignmentReport(
            len(units), actual_count, result="failure", kind="invalid"
        )
        report.blocks = [
            {"number": index + 1, "start": 0.0, "end": 0.0, "status": "unknown"}
            for index in range(len(units))
        ]
        report.message = "가사 정렬 결과를 읽지 못했습니다. 가사 순서와 누락을 확인하세요."
        alignment_report._describe(report, cli=source == "cli")
        aligned = []
    else:

        def judge(raw: Alignment) -> tuple[Alignment, AlignmentReport]:
            return _judge_alignment(raw, units, mono, cli=source == "cli")

        raw = aligned
        aligned, report = judge(raw)
        aligned, report = _restart_collapsed(
            raw,
            aligned,
            report,
            lambda sound, rest: _run_aligner(aligner, sound, rest, language, counts),
            judge,
            mono,
            lines,
            reporter,
        )
    report.warning_counts = counts
    if report.result == "partial":
        aligned = alignment_report.place_failed(aligned, units, report, len(mono) / 16000)
    log_path = align_log.write(
        report,
        source=source,
        language=language,
        model=align.MODEL_ID,
        device=device,
        original_seconds=vocals.shape[1] / audio.SAMPLE_RATE,
        trimmed_seconds=len(mono) / 16000,
    )
    report.log_path = str(log_path) if log_path is not None else None
    if report.result == "failure":
        raise alignment_report.AlignmentFailed(report)
    return aligned, report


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
    *,
    resolution: Resolution = DEFAULT_RESOLUTION,
    box: bool = False,
    box_opacity: int = 60,
    overrides: dict[int, list[tuple[float, float]]] | None = None,
    ruby: bool = False,
    title: str = "",
    artist: str | None = None,
    title_card: float | None = None,
    countdown: float | None = None,
    visualizer: Scene | None = None,
    shade: Shade = DARK,
    theme: VisualizerStyle = "smooth",
) -> tuple[Path | None, int]:
    from thebooth import subtitles

    return subtitles.write(
        path,
        units,
        aligned,
        resolution=resolution,
        box=box,
        box_opacity=box_opacity,
        overrides=overrides,
        ruby=ruby,
        title=title,
        artist=artist,
        title_card=title_card,
        countdown=countdown,
        visualizer=visualizer,
        shade=shade,
        theme=theme,
    )


def render_video(
    ass: Path | None,
    sound: Path,
    output: Path,
    ffmpeg: Path | None,
    reporter: Progress,
    renderer: Callable[[Path | None, Path, Path], None] | None = None,
    *,
    background: Path | None = None,
    source_video: Path | None = None,
    resolution: Resolution = DEFAULT_RESOLUTION,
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
        # 기존에 주입한 렌더러 호출과 호환되도록 영상·레이어가 있을 때만 인자를 넘긴다.
        extra: dict[str, Any] = {}
        if source_video is not None:
            extra["source_video"] = source_video
        if live is not None:
            extra["live"] = live
        video.render(
            ass,
            sound,
            output,
            ffmpeg,
            progress=reporter,
            background=background,
            resolution=resolution,
            **extra,
        )


def validate_make(
    input_path: Path,
    output_path: Path,
    semitones: int,
    *,
    models_root: Path,
    vocals_output: Path | None = None,
    mr_method: MrMethod = "stems",
    model_id: str = DEFAULT_MODEL_ID,
    separator_factory: Callable[[], tuple[Separator, str]] | None = None,
    guide: bool = False,
    guide_level_db: float = GUIDE_LEVEL_DEFAULT_DB,
    pitch_extractor: Literal["fcpe", "rmvpe"] = "fcpe",
    pitch_factory: Callable[[], tuple[PitchExtractor, str]] | None = None,
    lyrics: Path | None = None,
    lyrics_extra: Path | None = None,
    lyrics_lang: str = "ja",
    video_output: Path | None = None,
    aligner_factory: Callable[[], tuple[Aligner, str]] | None = None,
    video_renderer: Callable[[Path | None, Path, Path], None] | None = None,
    background: Path | None = None,
    video_background: Background | None = None,
    resolution: Resolution = DEFAULT_RESOLUTION,
    box: bool | None = None,
    box_opacity: int = 60,
    check_separator: bool = False,
) -> PreparedMake:
    """분리 전에 필요한 모든 검사. CLI와 HTTP 요청이 같은 규칙을 쓴다."""
    if not -audio.MAX_SEMITONES <= semitones <= audio.MAX_SEMITONES:
        raise ValueError(f"키 변경은 ±{audio.MAX_SEMITONES}반음까지: {semitones}")
    if not lyrics_lang.strip():
        raise ValueError("가사 정렬 언어 코드는 비워 둘 수 없습니다.")
    if video_output is not None or lyrics_lang != "ja":
        lyrics_lang = validate_lyrics_language(lyrics_lang)
    if video_output is not None and lyrics is None:
        raise ValueError("영상에는 가사 파일이 필요합니다.")
    if video_output is not None and video_output.suffix.lower() != ".mp4":
        raise ValueError("영상 출력은 .mp4만 지원합니다.")
    ass_output = video_output.with_suffix(".ass") if video_output is not None else None
    _check_paths(
        input_path, output_path, vocals_output, video_output, ass_output, lyrics, lyrics_extra
    )
    try:
        is_video, source_ffmpeg = (
            detect_video(input_path, models_root) if input_path.is_file() else (False, None)
        )
    except ValueError as exc:
        if str(exc) == VIDEO_FFMPEG_MISSING:
            raise ValueError(tools.ffmpeg_install_message()) from exc
        raise
    if output_path.suffix.lower() != ".mp3" or (
        vocals_output is not None and vocals_output.suffix.lower() != ".mp3"
    ):
        raise ValueError("출력은 .mp3만 지원합니다.")
    if mr_method not in ("stems", "subtract"):
        raise ValueError(f"MR 방식은 stems 또는 subtract여야 합니다: {option_value(mr_method)}")
    if pitch_extractor not in ("fcpe", "rmvpe"):
        raise ValueError(
            f"음높이 추출기는 fcpe 또는 rmvpe여야 합니다: {option_value(pitch_extractor)}"
        )
    lines: list[str] = []
    units: list[LyricUnit] = []
    ffmpeg: Path | None = None
    pitch_checkpoint: Path | None = None
    align_checkpoint: Path | None = None
    if video_output is not None:
        dimensions(resolution)
        alpha(box_opacity)
        if video_background is not None and video_background not in ("source", "image", "solid"):
            raise ValueError("영상 배경은 source, image 또는 solid여야 합니다.")
        selected_background(
            video_background or ("image" if background else None), is_video, background is not None
        )
        if background is not None:
            validate_background(background)
            if background.resolve() in {
                p.resolve()
                for p in (output_path, vocals_output, video_output, ass_output)
                if p is not None
            }:
                raise PathConflictError("배경 이미지와 출력 경로가 같습니다.")
        from thebooth import align
        from thebooth import lyrics as lyrics_module

        assert lyrics is not None
        lines, units = lyrics_module.load(lyrics, lyrics_extra)
        if aligner_factory is None:
            align_checkpoint = align.require_ready(models_root)
        if video_renderer is None:
            ffmpeg = tools.ffmpeg_path(models_root)
            tools.check_ass(ffmpeg)
        if background is not None:
            validation_ffmpeg = ffmpeg
            if validation_ffmpeg is None:
                with suppress(ModelNotInstalledError):
                    validation_ffmpeg = tools.ffmpeg_path(models_root)
            validate_image_content(background, validation_ffmpeg)
    if guide and not GUIDE_LEVEL_MIN_DB <= guide_level_db <= GUIDE_LEVEL_MAX_DB:
        raise ValueError(
            f"가이드 음량은 {GUIDE_LEVEL_MIN_DB:g}~{GUIDE_LEVEL_MAX_DB:g}dB: {guide_level_db}"
        )
    spec = models.get_spec(model_id)
    if spec.purpose != "vocal-separation":
        raise ValueError(f"보컬 분리 모델이 아닙니다: {model_id}")
    if not models.supports_platform(spec):
        raise ValueError(f"{model_id}: 이 플랫폼을 지원하지 않습니다.")
    if spec.arch not in ("htdemucs", "mel-band-roformer"):
        raise ValueError(f"지원하지 않는 모델 구조: {spec.arch} ({model_id})")
    if guide and pitch_factory is None:
        from thebooth import pitch

        pitch_checkpoint = pitch.require_ready(pitch_extractor, models_root)
    if check_separator and separator_factory is None:
        models.require_installed(model_id, models_root)
    if not input_path.is_file():
        raise ValueError(f"입력 파일이 없습니다: {input_path}")
    return PreparedMake(
        lyrics_lang,
        lines,
        units,
        ffmpeg,
        pitch_checkpoint,
        align_checkpoint,
        is_video,
        source_ffmpeg,
    )


def make(
    input_path: Path,
    output_path: Path,
    semitones: int,
    *,
    models_root: Path,
    cache_root: Path,
    vocals_output: Path | None = None,
    mr_method: MrMethod = "stems",
    model_id: str = DEFAULT_MODEL_ID,
    separator_factory: Callable[[], tuple[Separator, str]] | None = None,
    guide: bool = False,
    guide_level_db: float = GUIDE_LEVEL_DEFAULT_DB,
    pitch_extractor: Literal["fcpe", "rmvpe"] = "fcpe",
    pitch_factory: Callable[[], tuple[PitchExtractor, str]] | None = None,
    lyrics: Path | None = None,
    lyrics_extra: Path | None = None,
    lyrics_lang: str = "ja",
    video_output: Path | None = None,
    aligner_factory: Callable[[], tuple[Aligner, str]] | None = None,
    video_renderer: Callable[[Path | None, Path, Path], None] | None = None,
    background: Path | None = None,
    video_background: Background | None = None,
    resolution: Resolution = DEFAULT_RESOLUTION,
    box: bool | None = None,
    box_opacity: int = 60,
    ruby: bool = False,
    title: str = "",
    artist: str | None = None,
    title_card: float | None = None,
    countdown: float | None = None,
    progress: Progress | None = None,
    prepared: PreparedMake | None = None,
) -> MakeResult:
    reporter = progress if progress is not None else NullProgress()
    reporter.check_cancelled()
    if prepared is None:
        prepared = validate_make(
            input_path,
            output_path,
            semitones,
            models_root=models_root,
            vocals_output=vocals_output,
            mr_method=mr_method,
            model_id=model_id,
            separator_factory=separator_factory,
            guide=guide,
            guide_level_db=guide_level_db,
            pitch_extractor=pitch_extractor,
            pitch_factory=pitch_factory,
            lyrics=lyrics,
            lyrics_extra=lyrics_extra,
            lyrics_lang=lyrics_lang,
            video_output=video_output,
            aligner_factory=aligner_factory,
            video_renderer=video_renderer,
            background=background,
            video_background=video_background,
            resolution=resolution,
            box=box,
            box_opacity=box_opacity,
        )
    lyrics_lang, lines, units, ffmpeg = (
        prepared.lyrics_lang,
        prepared.lines,
        prepared.units,
        prepared.ffmpeg,
    )
    ass_output = video_output.with_suffix(".ass") if video_output is not None else None
    key = _cache_key(model_id, video_source=prepared.source_video)
    if guide:
        from thebooth import melody, pitch

        melody_key = f"{pitch.extractor_key(pitch_extractor)}-v{melody.MELODY_CACHE_VERSION}"
    reporter.stage("load")
    reporter.check_cancelled()
    if prepared.source_video:
        assert prepared.source_ffmpeg is not None
        with tempfile.TemporaryDirectory(prefix="thebooth-source-") as work:
            extracted = Path(work) / "source-audio.wav"
            extract_video_audio(input_path, extracted, prepared.source_ffmpeg)
            reporter.check_cancelled()
            mix = audio.load_audio(extracted)
            # 영상 입력의 캐시는 실제 분리 입력(추출 음원) 기준 — 곡 보관함과 같은 규칙
            input_sha = cache.file_sha256(extracted)
    else:
        mix = audio.load_audio(input_path)
        input_sha = cache.file_sha256(input_path)
    if mix.shape[1] == 0:
        raise ValueError(f"오디오가 비어 있습니다: {input_path}")
    reporter.check_cancelled()

    stems = cache.load(cache_root, input_sha, key)
    if stems is not None and not (stems.vocals.shape == stems.accompaniment.shape == mix.shape):
        stems = None  # 디코더가 바뀌어 길이가 달라진 옛 캐시 — 다시 분리
    device: str | None = None
    cache_hit = stems is not None
    if stems is None:
        reporter.stage("separate")
        reporter.check_cancelled()
        stems, device = separate_audio(mix, model_id, models_root, reporter, separator_factory)
        cache.save(cache_root, input_sha, key, stems)

    reporter.check_cancelled()
    shifted_mr = mix_audio(mix, stems, semitones, mr_method)
    note_count = 0
    note_cache_hit = False
    if guide:
        notes = cache.load_melody(cache_root, input_sha, key, melody_key)
        note_cache_hit = notes is not None
        if notes is None:
            reporter.stage("pitch")
            reporter.message(f"음높이 추출 중 ({pitch_extractor})...")
            reporter.check_cancelled()
            notes = extract_notes(
                stems.vocals,
                pitch_extractor,
                models_root,
                reporter,
                pitch_factory,
                prepared.pitch_checkpoint,
            )
            cache.save_melody(cache_root, input_sha, key, melody_key, notes)
            reporter.check_cancelled()
        note_count = len(notes)
        shifted_mr = add_guide(shifted_mr, notes, stems.vocals, semitones, guide_level_db)
    partial: dict[str, Path] = {}
    try:
        reporter.stage("write")
        reporter.check_cancelled()
        audio.write_mp3(output_path, shifted_mr)
        partial["output"] = output_path
        if vocals_output is not None:
            audio.write_mp3(vocals_output, audio.shift_key(stems.vocals, semitones))
            partial["vocals_output"] = vocals_output
        reporter.check_cancelled()
        alignment_cache_hit = False
        ass_backup: Path | None = None
        subtitle_overflow_count = 0
        if video_output is not None:
            chosen_background = selected_background(
                video_background or ("image" if background else None),
                prepared.source_video,
                background is not None,
            )
            align_key = alignment_key(input_sha, key, lines, lyrics_lang)
            reporter.stage("align")
            aligned = cache.load_alignment(cache_root, align_key, len(lines))
            if aligned is not None:
                from thebooth import align, alignment_report

                cached_mono = align._mono16(stems.vocals)
                aligned, _ = alignment_report.tidy(aligned, cached_mono)
                cached_report = alignment_report.analyze(aligned, units, cached_mono, cli=True)
                if cached_report.failed_blocks or cached_report.result == "failure":
                    aligned = None
            alignment_cache_hit = aligned is not None
            if aligned is None:
                reporter.message("가사 강제 정렬 중 (Whisper large-v3)...")
                reporter.check_cancelled()
                aligned, report = align_lyrics(
                    stems.vocals,
                    lines,
                    lyrics_lang,
                    models_root,
                    reporter,
                    aligner_factory,
                    prepared.align_checkpoint,
                    units=units,
                )
                if report.result == "success":
                    cache.save_alignment(cache_root, align_key, aligned)
                reporter.check_cancelled()
            assert ass_output is not None
            reporter.check_cancelled()
            reporter.stage("write")
            extras: SubtitleExtras = {}
            if ruby or title_card is not None or countdown is not None:
                extras = {
                    "ruby": ruby,
                    "title": title,
                    "artist": artist,
                    "title_card": title_card,
                    "countdown": countdown,
                }
            ass_backup, subtitle_overflow_count = write_subtitles(
                ass_output,
                units,
                aligned,
                resolution=resolution,
                box=box if box is not None else chosen_background != "solid",
                box_opacity=box_opacity,
                **extras,
            )
            partial["ass_output"] = ass_output
            if ass_backup is not None:
                partial["ass_backup"] = ass_backup
            reporter.check_cancelled()
            source: dict[str, Any] = (
                {"source_video": input_path} if chosen_background == "source" else {}
            )
            render_video(
                ass_output,
                output_path,
                video_output,
                ffmpeg,
                reporter,
                video_renderer,
                background=background if chosen_background == "image" else None,
                **source,
                resolution=resolution,
            )
            partial["video_output"] = video_output
            reporter.check_cancelled()
        return MakeResult(
            output_path,
            vocals_output,
            cache_hit,
            device,
            guide,
            note_count,
            note_cache_hit,
            video_output,
            ass_output,
            alignment_cache_hit,
            ass_backup,
            subtitle_overflow_count,
        )
    except BaseException as exc:
        if isinstance(exc, JobCancelled):
            exc.partial = partial or None
        elif partial:
            # 원래 예외 유형과 CLI 메시지는 유지하면서 작업에 완성된 경로를 전달한다.
            exc.__dict__["_thebooth_partial"] = partial.copy()
        raise


def _cache_key(model_id: str, *, video_source: bool = False) -> str:
    """모델·가중치·추론 설정(manifest)이나 분리 처리가 바뀌면 다른 캐시 칸을 쓰도록 한다."""
    spec = models.get_spec(model_id)
    material = "".join(sorted(f.sha256 for f in spec.files))
    if spec.config:  # 설정이 없는 모델(htdemucs)은 예전과 같은 키 — 기존 캐시 유지
        material += json.dumps(spec.config, sort_keys=True)
    digest = hashlib.sha256(material.encode()).hexdigest()[:12]
    key = f"{spec.id}-{digest}-v{SEPARATION_CACHE_VERSION}"
    return f"{key}-ffmpeg-audio-v1" if video_source else key


def _check_paths(
    input_path: Path,
    output_path: Path,
    vocals_output: Path | None,
    video_output: Path | None = None,
    ass_output: Path | None = None,
    lyrics: Path | None = None,
    lyrics_extra: Path | None = None,
) -> None:
    """입력과 출력, 출력끼리 같은 경로를 쓰지 않도록 한다."""
    src, out = input_path.resolve(), output_path.resolve()
    if out == src:
        raise PathConflictError(f"출력 경로가 원곡과 같습니다: {output_path}")
    if vocals_output is not None:
        voc = vocals_output.resolve()
        if voc in (src, out):
            raise PathConflictError(
                f"보컬 출력 경로가 원곡 또는 MR 출력과 같습니다: {vocals_output}"
            )
    seen = {src, out}
    if vocals_output is not None:
        seen.add(vocals_output.resolve())
    if video_output is not None:
        for path in (video_output, ass_output):
            if path is not None:
                resolved = path.resolve()
                if resolved in seen:
                    raise PathConflictError(
                        f"영상 또는 ASS 출력 경로가 다른 경로와 같습니다: {path}"
                    )
                seen.add(resolved)
    for path in (lyrics, lyrics_extra):
        if path is not None and path.resolve() in seen:
            raise PathConflictError(f"가사 입력 경로가 다른 입출력 경로와 같습니다: {path}")
