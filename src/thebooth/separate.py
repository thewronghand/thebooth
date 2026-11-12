"""Demucs 보컬 분리. 모델은 manifest로 받은 폴더에서 직접 로드한다 (HF 캐시·torch hub 미사용)."""

from pathlib import Path

import numpy as np
import torch
import yaml
from demucs.apply import BagOfModels, apply_model
from demucs.hf import load_safetensors_model

from thebooth.audio import SAMPLE_RATE, Audio
from thebooth.progress import ConsoleProgress, NullProgress, Progress
from thebooth.stems import Stems


def load_model(model_dir: Path, yaml_name: str) -> BagOfModels:
    """`<id>.yaml`(models·weights·segment)과 그 안의 서명별 safetensors로 BagOfModels를 만든다."""
    with (model_dir / yaml_name).open(encoding="utf-8") as fp:
        bag = yaml.safe_load(fp)
    models = [load_safetensors_model(model_dir / f"{sig}.safetensors") for sig in bag["models"]]
    model = BagOfModels(models, bag.get("weights"), bag.get("segment"))
    if model.samplerate != SAMPLE_RATE or model.audio_channels != 2:
        raise ValueError(f"예상과 다른 모델 형식: {model.samplerate}Hz {model.audio_channels}ch")
    if "vocals" not in model.sources:
        raise ValueError(f"보컬 스템이 없는 모델: {model.sources}")
    model.eval()
    return model


def separate(
    mix: Audio, model: BagOfModels, device: str, progress: Progress | bool | None = None
) -> Stems:
    """`mix`(2, N)를 보컬/반주로 나눈다. 정규화는 demucs CLI(`demucs.separate`)와 같은 방식."""
    reporter = (
        progress if progress is not None and not isinstance(progress, bool) else NullProgress()
    )
    reporter.check_cancelled()
    wav = torch.from_numpy(mix)
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std()
    if std == 0:  # 무음 — 0으로 나누지 않게
        std = torch.tensor(1.0)
    normalized = (wav - mean) / std
    with torch.no_grad():
        out = apply_model(
            model, normalized[None], device=device, progress=isinstance(reporter, ConsoleProgress)
        )[0]
    out = (out * std + mean).cpu()

    vocals_idx = model.sources.index("vocals")
    vocals = out[vocals_idx]
    accompaniment = out.sum(0) - vocals
    return Stems(
        vocals=np.ascontiguousarray(vocals.numpy(), dtype=np.float32),
        accompaniment=np.ascontiguousarray(accompaniment.numpy(), dtype=np.float32),
    )
