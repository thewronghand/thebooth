"""만들기를 시작하기 전에 하는 모든 검사."""

from __future__ import annotations

from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import audio, models, tools
from thebooth.make_options import (
    DEFAULT_MAKE,
    GUIDE_LEVEL_MAX_DB,
    GUIDE_LEVEL_MIN_DB,
    MakeOptions,
    SoundOptions,
    VideoOptions,
)
from thebooth.validation import option_value
from thebooth.video_options import (
    VIDEO_FFMPEG_MISSING,
    alpha,
    detect_video,
    dimensions,
    selected_background,
    validate_background,
    validate_image_content,
)

if TYPE_CHECKING:
    from thebooth.lyrics import LyricUnit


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
class PreparedMake:
    lyrics_lang: str
    lines: list[str]
    units: list[LyricUnit]
    ffmpeg: Path | None
    pitch_checkpoint: Path | None = None
    align_checkpoint: Path | None = None
    source_video: bool = False
    source_ffmpeg: Path | None = None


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


def _detect_video(input_path: Path, models_root: Path) -> tuple[bool, Path | None]:
    try:
        return detect_video(input_path, models_root) if input_path.is_file() else (False, None)
    except ValueError as exc:
        if str(exc) == VIDEO_FFMPEG_MISSING:
            raise ValueError(tools.ffmpeg_install_message()) from exc
        raise


def _check_background(
    video: VideoOptions, outputs: tuple[Path | None, ...], is_video: bool
) -> None:
    if video.video_background is not None and video.video_background not in (
        "source",
        "image",
        "solid",
    ):
        raise ValueError("영상 배경은 source, image 또는 solid여야 합니다.")
    selected_background(video.chosen_background, is_video, video.background is not None)
    if video.background is not None:
        validate_background(video.background)
        if video.background.resolve() in {p.resolve() for p in outputs if p is not None}:
            raise PathConflictError("배경 이미지와 출력 경로가 같습니다.")


@dataclass(frozen=True)
class _PreparedVideo:
    lines: list[str]
    units: list[LyricUnit]
    align_checkpoint: Path | None
    ffmpeg: Path | None


def _prepare_video(options: MakeOptions, models_root: Path) -> _PreparedVideo:
    from thebooth import align, lyrics

    video = options.video
    assert video.lyrics is not None
    lines, units = lyrics.load(video.lyrics, video.lyrics_extra)
    checkpoint: Path | None = None
    ffmpeg: Path | None = None
    if options.factories.aligner is None:
        checkpoint = align.require_ready(models_root)
    if options.video_renderer is None:
        ffmpeg = tools.ffmpeg_path(models_root)
        tools.check_ass(ffmpeg)
    if video.background is not None:
        validation_ffmpeg = ffmpeg
        if validation_ffmpeg is None:
            with suppress(models.ModelNotInstalledError):
                validation_ffmpeg = tools.ffmpeg_path(models_root)
        validate_image_content(video.background, validation_ffmpeg)
    return _PreparedVideo(lines, units, checkpoint, ffmpeg)


def _check_guide_level(sound: SoundOptions) -> None:
    if sound.guide and not GUIDE_LEVEL_MIN_DB <= sound.guide_level_db <= GUIDE_LEVEL_MAX_DB:
        raise ValueError(
            f"가이드 음량은 {GUIDE_LEVEL_MIN_DB:g}~{GUIDE_LEVEL_MAX_DB:g}dB: {sound.guide_level_db}"
        )


def _check_separation_model(model_id: str) -> None:
    spec = models.get_spec(model_id)
    if spec.purpose != "vocal-separation":
        raise ValueError(f"보컬 분리 모델이 아닙니다: {model_id}")
    if not models.supports_platform(spec):
        raise ValueError(f"{model_id}: 이 플랫폼을 지원하지 않습니다.")
    if spec.arch not in ("htdemucs", "mel-band-roformer"):
        raise ValueError(f"지원하지 않는 모델 구조: {spec.arch} ({model_id})")


def _lyrics_language(video: VideoOptions) -> str:
    language = video.lyrics_lang
    if not language.strip():
        raise ValueError("가사 정렬 언어 코드는 비워 둘 수 없습니다.")
    if video.output is not None or language != "ja":
        language = validate_lyrics_language(language)
    if video.output is not None and video.lyrics is None:
        raise ValueError("영상에는 가사 파일이 필요합니다.")
    if video.output is not None and video.output.suffix.lower() != ".mp4":
        raise ValueError("영상 출력은 .mp4만 지원합니다.")
    return language


def validate_make(
    input_path: Path,
    output_path: Path,
    semitones: int,
    options: MakeOptions = DEFAULT_MAKE,
    *,
    models_root: Path,
    check_separator: bool = False,
) -> PreparedMake:
    """분리 전에 필요한 모든 검사. CLI와 HTTP 요청이 같은 규칙을 쓴다."""
    sound, video, factories = options.sound, options.video, options.factories
    if not -audio.MAX_SEMITONES <= semitones <= audio.MAX_SEMITONES:
        raise ValueError(f"키 변경은 ±{audio.MAX_SEMITONES}반음까지: {semitones}")
    lyrics_lang = _lyrics_language(video)
    outputs = (output_path, options.vocals_output, video.output, video.ass_output)
    _check_paths(input_path, *outputs, video.lyrics, video.lyrics_extra)
    is_video, source_ffmpeg = _detect_video(input_path, models_root)
    if output_path.suffix.lower() != ".mp3" or (
        options.vocals_output is not None and options.vocals_output.suffix.lower() != ".mp3"
    ):
        raise ValueError("출력은 .mp3만 지원합니다.")
    if sound.mr_method not in ("stems", "subtract"):
        raise ValueError(
            f"MR 방식은 stems 또는 subtract여야 합니다: {option_value(sound.mr_method)}"
        )
    if sound.pitch_extractor not in ("fcpe", "rmvpe"):
        raise ValueError(
            f"음높이 추출기는 fcpe 또는 rmvpe여야 합니다: {option_value(sound.pitch_extractor)}"
        )
    prepared = _PreparedVideo([], [], None, None)
    if video.output is not None:
        dimensions(video.resolution)
        alpha(video.box_opacity)
        _check_background(video, outputs, is_video)
        prepared = _prepare_video(options, models_root)
    _check_guide_level(sound)
    _check_separation_model(sound.model_id)
    pitch_checkpoint: Path | None = None
    if sound.guide and factories.pitch is None:
        from thebooth import pitch

        pitch_checkpoint = pitch.require_ready(sound.pitch_extractor, models_root)
    if check_separator and factories.separator is None:
        models.require_installed(sound.model_id, models_root)
    if not input_path.is_file():
        raise ValueError(f"입력 파일이 없습니다: {input_path}")
    return PreparedMake(
        lyrics_lang,
        prepared.lines,
        prepared.units,
        prepared.ffmpeg,
        pitch_checkpoint,
        prepared.align_checkpoint,
        is_video,
        source_ffmpeg,
    )
