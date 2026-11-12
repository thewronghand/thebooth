"""`make` 파이프라인: 읽기 → 분리(캐시) → MR → 키 변경 → MP3. CLI와 이후 사이드카가 같이 쓴다."""

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from thebooth import audio, cache, models
from thebooth.stems import MrMethod, Stems, make_mr

SEPARATION_MODEL_ID = "htdemucs"

# 테스트에서 실제 모델 대신 끼울 수 있도록 분리 함수를 주입 가능하게 둔다
Separator = Callable[[audio.Audio], Stems]


class ModelNotInstalledError(Exception):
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
    yaml_name = next(f.name for f in spec.files if f.name.endswith(".yaml"))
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

    mix = audio.load_audio(input_path)
    input_sha = cache.file_sha256(input_path)

    stems = cache.load(cache_root, input_sha, SEPARATION_MODEL_ID)
    if stems is not None and stems.vocals.shape != mix.shape:
        stems = None  # 디코더가 바뀌어 길이가 달라진 옛 캐시 — 다시 분리
    device: str | None = None
    cache_hit = stems is not None
    if stems is None:
        factory = separator_factory or (lambda: demucs_separator(models_root))
        separator, device = factory()
        stems = separator(mix)
        cache.save(cache_root, input_sha, SEPARATION_MODEL_ID, stems)

    mr = make_mr(mix, stems, mr_method)
    audio.write_mp3(output_path, audio.shift_key(mr, semitones))
    if vocals_output is not None:
        audio.write_mp3(vocals_output, audio.shift_key(stems.vocals, semitones))
    return MakeResult(output_path, vocals_output, cache_hit, device)
