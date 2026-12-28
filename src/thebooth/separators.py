"""manifest의 모델로 보컬 분리기를 만든다."""

from __future__ import annotations

from pathlib import Path

from thebooth import models
from thebooth.make_options import DEFAULT_MODEL_ID, Separator
from thebooth.progress import ConsoleProgress, NullProgress, Progress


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
    config = spec.config
    if config is None:
        raise ValueError(f"RoFormer 설정이 없는 모델입니다: {model_id}")
    device = select_device()
    checkpoint = models.model_path(spec, models_root) / _file_with_suffix(spec, ".ckpt")
    model = load_model(config, checkpoint, device)
    return (lambda mix: separate(mix, model, config, device, progress=reporter)), device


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
