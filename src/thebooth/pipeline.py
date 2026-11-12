"""`make` 파이프라인: 읽기 → 분리 → MR·가이드 → 키 변경 → MP3."""

from __future__ import annotations

import hashlib
import json
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from thebooth import audio, cache, models
from thebooth.models import ModelNotInstalledError as ModelNotInstalledError
from thebooth.stems import MrMethod, Stems, make_mr

if TYPE_CHECKING:
    from thebooth.pitch import PitchExtractor

DEFAULT_MODEL_ID = "htdemucs"
GUIDE_LEVEL_MIN_DB = -30.0
GUIDE_LEVEL_MAX_DB = 6.0
GUIDE_LEVEL_DEFAULT_DB = -6.0
# 분리 처리(정규화·구간 나누기 등)처럼 결과가 달라지는 코드를 바꾸면 올린다 — 옛 캐시를 무효화
SEPARATION_CACHE_VERSION = 1

# 테스트에서 실제 모델 대신 끼울 수 있도록 분리 함수를 주입 가능하게 둔다
Separator = Callable[[audio.Audio], Stems]


class PathConflictError(ValueError):
    pass


@dataclass(frozen=True)
class MakeResult:
    output: Path
    vocals_output: Path | None
    cache_hit: bool
    device: str | None  # 캐시 적중이면 분리를 안 했으므로 None
    guide: bool = False
    note_count: int = 0
    note_cache_hit: bool = False


def _file_with_suffix(spec: models.ModelSpec, suffix: str) -> str:
    name = next((f.name for f in spec.files if f.name.endswith(suffix)), None)
    if name is None:
        raise ValueError(f"manifest의 '{spec.id}'에 {suffix} 파일이 없습니다")
    return name


def demucs_separator(
    models_root: Path, progress: bool = True, model_id: str = DEFAULT_MODEL_ID
) -> tuple[Separator, str]:
    """manifest 경로에서 Demucs를 로드한 분리 함수와 사용할 장치를 돌려준다."""
    # torch·demucs import는 몇 초 걸리므로 실제로 분리할 때만 한다
    from thebooth.devices import select_device
    from thebooth.separate import load_model, separate

    spec = models.require_installed(model_id, models_root)
    model = load_model(models.model_path(spec, models_root), _file_with_suffix(spec, ".yaml"))
    device = select_device()
    return (lambda mix: separate(mix, model, device, progress=progress)), device


def roformer_separator(
    models_root: Path, model_id: str, progress: bool = True
) -> tuple[Separator, str]:
    """manifest 경로에서 Mel-Band RoFormer를 로드한 분리 함수와 사용할 장치를 돌려준다."""
    from thebooth.devices import select_device
    from thebooth.roformer import ChunkProgress, load_model, separate

    spec = models.require_installed(model_id, models_root)
    device = select_device()
    checkpoint = models.model_path(spec, models_root) / _file_with_suffix(spec, ".ckpt")
    model = load_model(spec.config, checkpoint, device)

    on_chunk: ChunkProgress | None = None
    if progress:

        def on_chunk(done: int, total: int) -> None:
            end = "\n" if done == total else ""
            print(f"\r  분리 {done}/{total} 구간", end=end, file=sys.stderr, flush=True)

    return (lambda mix: separate(mix, model, spec.config, device, on_chunk=on_chunk)), device


def separator_for(model_id: str, models_root: Path) -> tuple[Separator, str]:
    """manifest의 `arch`로 분리기를 고른다."""
    spec = models.get_spec(model_id)
    if spec.purpose != "vocal-separation":
        raise ValueError(f"보컬 분리 모델이 아닙니다: {model_id} ({spec.purpose})")
    arch = spec.arch
    if arch == "htdemucs":
        return demucs_separator(models_root, model_id=model_id)
    if arch == "mel-band-roformer":
        return roformer_separator(models_root, model_id)
    raise ValueError(f"지원하지 않는 모델 구조: {arch} ({model_id})")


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
) -> MakeResult:
    if not -audio.MAX_SEMITONES <= semitones <= audio.MAX_SEMITONES:
        # 몇 분짜리 분리를 돌린 뒤에 실패하지 않도록 먼저 확인한다
        raise ValueError(f"키 변경은 ±{audio.MAX_SEMITONES}반음까지: {semitones}")
    _check_paths(input_path, output_path, vocals_output)
    # `not (범위)` 형태로 쓴다 — NaN은 비교가 전부 False라 `x < MIN or x > MAX`로 쓰면 빠져나가
    # 출력 전체를 NaN으로 만든다 (click FloatRange가 실제로 그렇게 통과시킨다)
    if guide and not GUIDE_LEVEL_MIN_DB <= guide_level_db <= GUIDE_LEVEL_MAX_DB:
        raise ValueError(
            f"가이드 음량은 {GUIDE_LEVEL_MIN_DB:g}~{GUIDE_LEVEL_MAX_DB:g}dB: {guide_level_db}"
        )
    if models.get_spec(model_id).purpose != "vocal-separation":  # 모르는 모델은 KeyError
        raise ValueError(f"보컬 분리 모델이 아닙니다: {model_id}")
    key = _cache_key(model_id)

    if guide:
        # scipy와 추출기 구현은 가이드가 켜졌을 때만 불러온다.
        from thebooth import melody, pitch

        melody_key = f"{pitch.extractor_key(pitch_extractor)}-v{melody.MELODY_CACHE_VERSION}"
        if pitch_factory is None:
            pitch.require_ready(pitch_extractor, models_root)

    mix = audio.load_audio(input_path)
    if mix.shape[1] == 0:
        raise ValueError(f"오디오가 비어 있습니다: {input_path}")
    input_sha = cache.file_sha256(input_path)

    stems = cache.load(cache_root, input_sha, key)
    if stems is not None and not (stems.vocals.shape == stems.accompaniment.shape == mix.shape):
        stems = None  # 디코더가 바뀌어 길이가 달라진 옛 캐시 — 다시 분리
    device: str | None = None
    cache_hit = stems is not None
    if stems is None:
        factory = separator_factory or (lambda: separator_for(model_id, models_root))
        separator, device = factory()
        stems = separator(mix)
        # 분리 모델(가라오케 1.7GB)을 음높이 추출 전에 놓아 GPU 메모리를 비운다
        del separator, factory
        cache.save(cache_root, input_sha, key, stems)

    mr = make_mr(mix, stems, mr_method)
    shifted_mr = audio.shift_key(mr, semitones)
    note_count = 0
    note_cache_hit = False
    if guide:
        notes = cache.load_melody(cache_root, input_sha, key, melody_key)
        note_cache_hit = notes is not None
        if notes is None:
            print(f"음높이 추출 중 ({pitch_extractor})...", file=sys.stderr, flush=True)
            pitch_loader = pitch_factory or (
                lambda: pitch.extractor_for(pitch_extractor, models_root)
            )
            extractor, _ = pitch_loader()
            notes = melody.to_notes(extractor(stems.vocals))
            cache.save_melody(cache_root, input_sha, key, melody_key, notes)
        note_count = len(notes)
        shifted_mr = shifted_mr + melody.guide_track(notes, stems.vocals, semitones, guide_level_db)
    audio.write_mp3(output_path, shifted_mr)
    if vocals_output is not None:
        audio.write_mp3(vocals_output, audio.shift_key(stems.vocals, semitones))
    return MakeResult(
        output_path, vocals_output, cache_hit, device, guide, note_count, note_cache_hit
    )


def _cache_key(model_id: str) -> str:
    """모델·가중치·추론 설정(manifest)이나 분리 처리가 바뀌면 다른 캐시 칸을 쓰도록 한다."""
    spec = models.get_spec(model_id)
    material = "".join(sorted(f.sha256 for f in spec.files))
    if spec.config:  # 설정이 없는 모델(htdemucs)은 예전과 같은 키 — 기존 캐시 유지
        material += json.dumps(spec.config, sort_keys=True)
    digest = hashlib.sha256(material.encode()).hexdigest()[:12]
    return f"{spec.id}-{digest}-v{SEPARATION_CACHE_VERSION}"


def _check_paths(input_path: Path, output_path: Path, vocals_output: Path | None) -> None:
    """원곡을 MR로 덮어쓰거나 MR을 보컬로 덮어쓰는 실수를 막는다."""
    src, out = input_path.resolve(), output_path.resolve()
    if out == src:
        raise PathConflictError(f"출력 경로가 원곡과 같습니다: {output_path}")
    if vocals_output is not None:
        voc = vocals_output.resolve()
        if voc in (src, out):
            raise PathConflictError(
                f"--vocals 경로가 원곡 또는 MR 출력과 같습니다: {vocals_output}"
            )
