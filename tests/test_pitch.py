import dataclasses
from importlib.util import find_spec
from pathlib import Path
from typing import Literal

import numpy as np
import pytest

from thebooth import audio, cache, devices, models, paths, pitch
from thebooth.models import ModelNotInstalledError


def test_mono_resampling_and_peak_limit() -> None:
    t = np.arange(audio.SAMPLE_RATE) / audio.SAMPLE_RATE
    tone = (1.6 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)
    mono = pitch._mono16(np.stack((tone, tone)))
    assert mono.shape == (pitch.F0_SAMPLE_RATE,)
    assert mono.dtype == np.float32
    assert np.abs(mono).max() == pytest.approx(0.9, abs=1e-6)


def test_fcpe_rejects_wrong_bundled_hash(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    fake = tmp_path / "fcpe.pt"
    fake.write_bytes(b"not the bundled weights")
    monkeypatch.setattr(pitch, "_bundled_fcpe_path", lambda: fake)
    with pytest.raises(ValueError, match="sha256.*다릅니다"):
        pitch.extractor_for("fcpe", tmp_path)


def test_fcpe_masks_out_of_range_without_clamping(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    import torch
    import torchfcpe

    checkpoint = tmp_path / "fake.pt"
    checkpoint.write_bytes(b"fake weights")
    options: list[dict[str, object]] = []

    class FakeFCPE:
        def infer(self, _wav: torch.Tensor, **kwargs: object) -> torch.Tensor:
            options.append(kwargs)
            result = torch.tensor([1300.0, 50.0, 440.0], dtype=torch.float32)
            maximum = kwargs.get("f0_max")
            if isinstance(maximum, (float, int)):
                result = result.clamp(max=maximum)
            return result.reshape(1, 3, 1)

    monkeypatch.setattr(pitch, "_bundled_fcpe_path", lambda: checkpoint)
    monkeypatch.setattr(cache, "file_sha256", lambda _path: pitch.FCPE_SHA256)
    monkeypatch.setattr(devices, "select_device", lambda: "cpu")
    monkeypatch.setattr(torchfcpe, "spawn_infer_model_from_pt", lambda *_args, **_kw: FakeFCPE())
    extract, _ = pitch.extractor_for("fcpe", tmp_path)
    track = extract(np.zeros((2, audio.SAMPLE_RATE), dtype=np.float32))
    np.testing.assert_array_equal(track.f0, [0, 0, 440])
    assert "f0_min" not in options[0] and "f0_max" not in options[0]


def test_rmvpe_requires_manifest_model(tmp_path: Path) -> None:
    with pytest.raises(ModelNotInstalledError, match="models pull rmvpe"):
        pitch.extractor_for("rmvpe", tmp_path)


def test_rmvpe_cache_key_tracks_manifest_hash(monkeypatch: pytest.MonkeyPatch) -> None:
    spec = models.get_spec("rmvpe")
    before = pitch.extractor_key("rmvpe")
    changed = dataclasses.replace(
        spec, files=(dataclasses.replace(spec.files[0], sha256="0" * 64),)
    )
    monkeypatch.setattr(models, "get_spec", lambda _id: changed)
    assert pitch.extractor_key("rmvpe") != before
    assert pitch.FCPE_SHA256 in pitch.extractor_key("fcpe")


@pytest.mark.slow
@pytest.mark.parametrize("extractor", ["fcpe", "rmvpe"])
def test_real_extractors_detect_220hz(extractor: Literal["fcpe", "rmvpe"]) -> None:
    if extractor == "fcpe":
        if find_spec("torchfcpe") is None or not pitch._bundled_fcpe_path().is_file():
            pytest.skip("torchfcpe 동봉 가중치 미설치")
    elif not models.is_installed(models.get_spec("rmvpe"), paths.models_dir()):
        pytest.skip("rmvpe 미설치 — `thebooth models pull rmvpe`")

    t = np.arange(audio.SAMPLE_RATE * 2) / audio.SAMPLE_RATE
    tone = (0.4 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)
    extract, device = pitch.extractor_for(extractor, paths.models_dir())
    track = extract(np.stack((tone, tone)))
    assert device in ("cuda", "mps", "cpu")
    assert track.f0.dtype == np.float32
    assert track.hop_seconds == 0.01
    assert track.f0.shape == (201,)
    voiced = track.f0[track.f0 > 0]
    assert len(voiced) > 0
    assert float(np.median(voiced)) == pytest.approx(220, rel=0.01)
    short = extract(np.stack((tone[:441], tone[:441])))  # 10ms도 추론 경계에서 오류가 나지 않는다
    assert short.f0.shape == (2,)
    assert np.isfinite(short.f0).all()


def test_mask_range_marks_out_of_range_f0_unvoiced() -> None:
    f0 = np.array([0, 30, 59.9, 60, 440, 1200, 1201, 3000], dtype=np.float32)
    masked = pitch._mask_range(f0)
    np.testing.assert_array_equal(masked, [0, 0, 0, 60, 440, 1200, 0, 0])
    assert f0[1] == 30  # 입력은 바꾸지 않는다


@pytest.mark.parametrize(
    ("setting", "value", "changed"),
    [
        ("F0_SAMPLE_RATE", 22050, ("fcpe", "rmvpe")),
        ("F0_HOP", 320, ("fcpe", "rmvpe")),
        ("INPUT_PEAK", 0.8, ("fcpe", "rmvpe")),
        ("F0_MIN_HZ", 70.0, ("fcpe", "rmvpe")),
        ("F0_MAX_HZ", 1100.0, ("fcpe", "rmvpe")),
        ("FCPE_THRESHOLD", 0.01, ("fcpe",)),
        ("FCPE_DECODER_MODE", "argmax", ("fcpe",)),
        ("FCPE_INTERP_UV", True, ("fcpe",)),
        ("RMVPE_THRESHOLD", 0.05, ("rmvpe",)),
    ],
)
def test_extractor_key_includes_inference_settings(
    monkeypatch: pytest.MonkeyPatch, setting: str, value: object, changed: tuple[str, ...]
) -> None:
    before = {name: pitch.extractor_key(name) for name in ("fcpe", "rmvpe")}
    monkeypatch.setattr(pitch, setting, value)
    for name in ("fcpe", "rmvpe"):
        assert (pitch.extractor_key(name) != before[name]) == (name in changed)
