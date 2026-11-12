"""`make` 파이프라인: 읽기 → 분리(캐시) → MR → 키 변경 → MP3. CLI와 이후 사이드카가 같이 쓴다."""

import hashlib
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from thebooth import audio, cache, models
from thebooth.stems import MrMethod, Stems, make_mr

SEPARATION_MODEL_ID = "htdemucs"
# separate()의 정규화·옵션처럼 결과가 달라지는 처리를 바꾸면 올린다 — 옛 캐시를 무효화
SEPARATION_CACHE_VERSION = 1

# 테스트에서 실제 모델 대신 끼울 수 있도록 분리 함수를 주입 가능하게 둔다
Separator = Callable[[audio.Audio], Stems]


class ModelNotInstalledError(Exception):
    pass


class PathConflictError(ValueError):
    pass


@dataclass(frozen=True)
class MakeResult:
    output: Path
    vocals_output: Path | None
    cache_hit: bool
    device: str | None  # 캐시 적중이면 분리를 안 했으므로 None


def demucs_separator(models_root: Path, progress: bool = True) -> tuple[Separator, str]:
    """manifest 경로에서 htdemucs를 로드한 분리 함수와 사용할 장치를 돌려준다."""
    # torch·demucs import는 몇 초 걸리므로 실제로 분리할 때만 한다
    from thebooth.separate import load_model, select_device, separate

    spec = models.get_spec(SEPARATION_MODEL_ID)
    if not models.is_installed(spec, models_root):
        raise ModelNotInstalledError(
            f"모델 '{spec.id}'이 없습니다. 먼저 `thebooth models pull {spec.id}`를 실행하세요."
        )
    yaml_name = next((f.name for f in spec.files if f.name.endswith(".yaml")), None)
    if yaml_name is None:
        raise ValueError(f"manifest의 '{spec.id}'에 yaml 파일이 없습니다")
    model = load_model(models.model_path(spec, models_root), yaml_name)
    device = select_device()
    return (lambda mix: separate(mix, model, device, progress=progress)), device


def make(
    input_path: Path,
    output_path: Path,
    semitones: int,
    *,
    models_root: Path,
    cache_root: Path,
    vocals_output: Path | None = None,
    mr_method: MrMethod = "subtract",
    separator_factory: Callable[[], tuple[Separator, str]] | None = None,
) -> MakeResult:
    if not -audio.MAX_SEMITONES <= semitones <= audio.MAX_SEMITONES:
        # 몇 분짜리 분리를 돌린 뒤에 실패하지 않도록 먼저 확인한다
        raise ValueError(f"키 변경은 ±{audio.MAX_SEMITONES}반음까지: {semitones}")
    _check_paths(input_path, output_path, vocals_output)

    mix = audio.load_audio(input_path)
    if mix.shape[1] == 0:
        raise ValueError(f"오디오가 비어 있습니다: {input_path}")
    input_sha = cache.file_sha256(input_path)
    key = _cache_key()

    stems = cache.load(cache_root, input_sha, key)
    if stems is not None and not (stems.vocals.shape == stems.accompaniment.shape == mix.shape):
        stems = None  # 디코더가 바뀌어 길이가 달라진 옛 캐시 — 다시 분리
    device: str | None = None
    cache_hit = stems is not None
    if stems is None:
        factory = separator_factory or (lambda: demucs_separator(models_root))
        separator, device = factory()
        stems = separator(mix)
        cache.save(cache_root, input_sha, key, stems)

    mr = make_mr(mix, stems, mr_method)
    audio.write_mp3(output_path, audio.shift_key(mr, semitones))
    if vocals_output is not None:
        audio.write_mp3(vocals_output, audio.shift_key(stems.vocals, semitones))
    return MakeResult(output_path, vocals_output, cache_hit, device)


def _cache_key() -> str:
    """모델 가중치가 바뀌거나(manifest 갱신) 분리 처리가 바뀌면 다른 캐시 칸을 쓰도록 한다."""
    spec = models.get_spec(SEPARATION_MODEL_ID)
    weights = "".join(sorted(f.sha256 for f in spec.files))
    digest = hashlib.sha256(weights.encode()).hexdigest()[:12]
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
