from pathlib import Path

import numpy as np
import pytest
from pedalboard.io import AudioFile

from thebooth import audio

SR = audio.SAMPLE_RATE


def _sine(freq: float, seconds: float = 2.0, sr: int = SR) -> audio.Audio:
    t = np.arange(int(sr * seconds)) / sr
    tone = (0.4 * np.sin(2 * np.pi * freq * t)).astype(np.float32)
    return np.stack([tone, tone])


def _pitch_hz(signal: audio.Audio, sr: int = SR) -> float:
    """파워 스펙트럼 무게중심(50~4000Hz)으로 본 음높이.

    Rubber Band는 순수 사인파에 미세한 변조(곁띠)를 만들어 최대 피크 하나만 보면 반음 가까이
    빗나간다. 곁띠는 중심 주파수 양옆에 대칭으로 생기므로 무게중심은 안정적이다.
    """
    mono = signal.mean(axis=0)
    # 피치 시프터의 시작·끝 과도구간을 피해 가운데만 본다
    mid = mono[len(mono) // 4 : 3 * len(mono) // 4]
    power = np.abs(np.fft.rfft(mid * np.hanning(len(mid)))) ** 2
    freqs = np.fft.rfftfreq(len(mid), 1 / sr)
    band = (freqs > 50) & (freqs < 4000)
    return float((power[band] * freqs[band]).sum() / power[band].sum())


def _semitones_between(measured: float, reference: float) -> float:
    return float(12 * np.log2(measured / reference))


@pytest.mark.parametrize("semitones", [-2, 3, 12, -12])
def test_shift_key_moves_frequency(semitones: int) -> None:
    shifted = audio.shift_key(_sine(440.0), semitones)
    # 실측 오차는 0.05반음 이내 — 반음 하나 틀리면(부호·off-by-one) 확실히 걸리도록 0.15로 둔다
    assert _semitones_between(_pitch_hz(shifted), 440.0) == pytest.approx(semitones, abs=0.15)


def test_shift_key_keeps_length() -> None:
    src = _sine(440.0)
    assert audio.shift_key(src, -2).shape == src.shape  # 템포 유지 = 길이 유지


def test_shift_key_zero_is_identity() -> None:
    src = _sine(440.0)
    assert audio.shift_key(src, 0) is src


@pytest.mark.parametrize("semitones", [13, -13])
def test_shift_key_rejects_out_of_range(semitones: int) -> None:
    with pytest.raises(ValueError):
        audio.shift_key(_sine(440.0), semitones)


def test_load_audio_resamples_and_upmixes(tmp_path: Path) -> None:
    path = tmp_path / "mono22k.wav"
    tone = _sine(440.0, sr=22050)[:1]
    with AudioFile(str(path), "w", 22050, 1) as f:
        f.write(tone)
    loaded = audio.load_audio(path)
    assert loaded.shape[0] == 2
    assert loaded.dtype == np.float32
    assert loaded.shape[1] == pytest.approx(tone.shape[1] * 2, abs=4)
    np.testing.assert_array_equal(loaded[0], loaded[1])
    assert _pitch_hz(loaded) == pytest.approx(440.0, rel=0.01)


def test_fit_peak_scales_hot_audio_down_uniformly() -> None:
    hot = _sine(440.0) * 4  # 피크 1.6 (+4dBFS) — 실측 마스터와 같은 수준
    fitted = audio.fit_peak(hot)
    assert 20 * np.log10(np.abs(fitted).max()) == pytest.approx(audio.PEAK_CEILING_DB, abs=0.01)
    # 자르지 않고 음량만 줄였으므로 파형 모양(비율)이 그대로다
    np.testing.assert_allclose(fitted / np.abs(fitted).max(), hot / np.abs(hot).max(), atol=1e-6)


def test_fit_peak_leaves_quiet_audio_untouched() -> None:
    quiet = _sine(440.0)  # 피크 0.4
    assert audio.fit_peak(quiet) is quiet
    assert audio.fit_peak(np.zeros((2, 10), dtype=np.float32)).max() == 0.0


def test_write_mp3_does_not_clip_hot_audio(tmp_path: Path) -> None:
    """원곡이 +4dBFS여도 저장된 MP3에 ±1에 붙은(잘린) 샘플이 없어야 한다."""
    path = tmp_path / "hot.mp3"
    audio.write_mp3(path, _sine(440.0) * 4)
    with AudioFile(str(path)) as f:
        decoded = f.read(f.frames)
    assert int((np.abs(decoded) >= 0.999).sum()) == 0
    assert np.abs(decoded).max() < 1.0


def test_write_mp3_is_320k_stereo_44k(tmp_path: Path) -> None:
    path = tmp_path / "out.mp3"
    audio.write_mp3(path, _sine(440.0) * 3)  # 클리핑 구간 포함
    header = path.read_bytes()[:4]
    assert header[0] == 0xFF and header[1] & 0xE0 == 0xE0  # MPEG 프레임 동기
    assert header[2] >> 4 == 0b1110  # MPEG-1 Layer III 비트레이트 인덱스 14 = 320kbps
    with AudioFile(str(path)) as f:
        assert f.samplerate == SR
        assert f.num_channels == 2
