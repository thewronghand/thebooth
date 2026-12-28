"""구간 나누기·겹쳐 더하기 검증. 실제 모델 대신 '원곡 × 고정 배율'을 내는 가짜 모델을 쓴다.

가짜 모델은 위치와 무관하게 같은 배율을 내므로, 창·가중치 합이 맞으면 결과가 원곡 × 배율과 정확히
같아야 한다. 구간 경계에서 0으로 나누거나 가중치가 어긋나면 여기서 드러난다.
"""

from pathlib import Path

import numpy as np
import pytest
import torch

from thebooth import models, paths, roformer
from thebooth.audio import Audio
from thebooth.separators import roformer_separator

SR = 44100


class ScaleModel(torch.nn.Module):
    def __init__(self, gains: list[float]) -> None:
        super().__init__()
        self.gains = gains
        self.inputs: list[torch.Tensor] = []

    def forward(self, x: torch.Tensor) -> torch.Tensor:  # x: (1, 2, C)
        self.inputs.append(x)
        if len(self.gains) == 1:
            return x * self.gains[0]
        return torch.stack([x * g for g in self.gains], dim=1)  # (1, S, 2, C)


def _noise(seconds: float, peak: float = 0.5) -> Audio:
    rng = np.random.default_rng(0)
    x = rng.uniform(-1, 1, (2, int(SR * seconds))).astype(np.float32)
    return np.asarray(x * (peak / np.abs(x).max()), dtype=np.float32)


@pytest.mark.parametrize("num_overlap", [1, 2, 8])
@pytest.mark.parametrize("seconds", [0.3, 1.0, 3.7])
def test_demix_reconstructs_exactly(num_overlap: int, seconds: float) -> None:
    mix = _noise(seconds)
    out = roformer.demix(
        mix,
        ScaleModel([0.25, 0.75]),
        num_stems=2,
        chunk_size=SR // 2,  # 곡보다 짧은 구간·긴 구간 모두 나오게
        num_overlap=num_overlap,
        device="cpu",
    )
    assert out.shape == (2, *mix.shape)
    assert np.isfinite(out).all()
    np.testing.assert_allclose(out[0], mix * 0.25, atol=1e-5)
    np.testing.assert_allclose(out[1], mix * 0.75, atol=1e-5)


def test_demix_reports_progress() -> None:
    seen: list[tuple[int, int]] = []
    roformer.demix(
        _noise(2.0),
        ScaleModel([1.0]),
        num_stems=1,
        chunk_size=SR // 2,
        num_overlap=2,
        device="cpu",
        on_chunk=lambda d, t: seen.append((d, t)),
    )
    assert seen[-1][0] == seen[-1][1] == len(seen)


def _config(stems: list[str]) -> models.RoformerConfig:
    return {"model": {}, "stems": stems, "chunk_size": SR // 2, "num_overlap": 2}


def test_separate_single_stem_derives_accompaniment() -> None:
    mix = _noise(1.5)
    stems = roformer.separate(mix, ScaleModel([0.4]), _config(["vocals"]), "cpu")
    np.testing.assert_allclose(stems.vocals, mix * 0.4, atol=1e-5)
    np.testing.assert_allclose(stems.accompaniment, mix * 0.6, atol=1e-5)


def test_separate_two_stems_uses_instrumental_output() -> None:
    mix = _noise(1.5)
    stems = roformer.separate(
        mix, ScaleModel([0.3, 0.5]), _config(["vocals", "instrumental"]), "cpu"
    )
    np.testing.assert_allclose(stems.vocals, mix * 0.3, atol=1e-5)
    np.testing.assert_allclose(stems.accompaniment, mix * 0.5, atol=1e-5)


def test_separate_lowers_hot_input_and_restores_level() -> None:
    hot = _noise(1.5, peak=1.6)  # 실측 마스터 수준 (+4dBFS)
    model = ScaleModel([0.5])
    stems = roformer.separate(hot, model, _config(["vocals"]), "cpu")
    fed_peak = max(float(x.abs().max()) for x in model.inputs)
    assert fed_peak == pytest.approx(roformer.INPUT_PEAK, abs=1e-4)
    np.testing.assert_allclose(stems.vocals, hot * 0.5, atol=1e-4)  # 출력은 원래 음량


def test_separate_leaves_quiet_input_alone() -> None:
    quiet = _noise(1.5, peak=0.5)
    model = ScaleModel([0.5])
    roformer.separate(quiet, model, _config(["vocals"]), "cpu")
    assert max(float(x.abs().max()) for x in model.inputs) == pytest.approx(0.5, abs=1e-4)


def test_separate_rejects_model_without_vocals() -> None:
    with pytest.raises(ValueError, match="보컬"):
        roformer.separate(_noise(0.5), ScaleModel([1.0]), _config(["drums"]), "cpu")


def test_load_model_rejects_chunk_not_multiple_of_hop(tmp_path: Path) -> None:
    config: models.RoformerConfig = {
        **_config(["vocals"]),
        "model": {"stft_hop_length": 441},
        "chunk_size": 441 * 10 + 1,
    }
    with pytest.raises(ValueError, match="배수"):
        roformer.load_model(config, tmp_path / "x.ckpt", "cpu")


def test_load_model_corrupt_checkpoint_explains_repull(tmp_path: Path) -> None:
    spec = models.get_spec("melband-roformer")
    bad = tmp_path / "MelBandRoformer.ckpt"
    bad.write_bytes(b"not a checkpoint")
    assert spec.config is not None
    with pytest.raises(ValueError, match="models pull"):
        roformer.load_model(spec.config, bad, "cpu")


# --- 실제 모델 (설치돼 있을 때만) ---


@pytest.mark.slow
@pytest.mark.parametrize("model_id", ["melband-roformer", "melband-roformer-karaoke"])
def test_real_roformer_loads_and_separates(model_id: str, tmp_path: Path) -> None:
    spec = models.get_spec(model_id)
    if not models.is_installed(spec, paths.models_dir()):
        pytest.skip(f"{model_id} 미설치 — `thebooth models pull {model_id}`")
    separator, device = roformer_separator(paths.models_dir(), model_id, progress=False)
    mix = _noise(3.0, peak=0.3)
    stems = separator(mix)
    assert device in ("cuda", "mps", "cpu")
    assert stems.vocals.shape == stems.accompaniment.shape == mix.shape
    assert np.isfinite(stems.vocals).all() and np.isfinite(stems.accompaniment).all()
