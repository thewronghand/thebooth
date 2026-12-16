import json
from pathlib import Path

import numpy as np
import pytest

from thebooth import audio, melody, pitch


def _track(f0: np.ndarray) -> pitch.F0Track:
    return pitch.F0Track(np.asarray(f0, dtype=np.float32))


def _fundamental(
    signal: np.ndarray, expected: float, sample_rate: int = audio.SAMPLE_RATE
) -> float:
    """기본음 근처 대역의 스펙트럼 무게중심을 쓴다 (배음 피크는 제외)."""
    windowed = signal * np.hanning(len(signal))
    power = np.abs(np.fft.rfft(windowed)) ** 2
    frequencies = np.fft.rfftfreq(len(signal), 1 / sample_rate)
    band = np.abs(frequencies - expected) < 5
    assert power[band].sum() > 1
    return float((frequencies[band] * power[band]).sum() / power[band].sum())


def test_constant_pitch_becomes_one_note() -> None:
    notes = melody.to_notes(_track(np.full(200, 220.0)))
    assert notes == [melody.Note(0.0, 2.0, 57)]


def test_vibrato_stays_one_semitone() -> None:
    seconds = np.arange(300) * pitch.HOP_SECONDS
    vibrato = 440 * 2 ** ((40 * np.sin(2 * np.pi * 5.5 * seconds)) / 1200)
    assert melody.to_notes(_track(vibrato)) == [melody.Note(0.0, 3.0, 69)]


def test_short_intruding_note_is_removed() -> None:
    f0 = np.full(200, 220.0)
    f0[80:83] = 440.0
    assert melody.to_notes(_track(f0)) == [melody.Note(0.0, 2.0, 57)]


def test_short_note_is_discarded_before_merging(monkeypatch: pytest.MonkeyPatch) -> None:
    # 중앙값 필터가 B를 지우지 않은 상황을 만들어 후처리 순서를 직접 확인한다.
    monkeypatch.setattr(melody, "medfilt", lambda values, _size: values)
    f0 = np.full(200, 220.0)
    f0[80:83] = 440.0
    assert melody.to_notes(_track(f0)) == [melody.Note(0.0, 2.0, 57)]


def test_short_equal_notes_are_discarded_before_gap_merge(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(melody, "medfilt", lambda values, _size: values)
    f0 = np.concatenate((np.full(6, 220.0), np.zeros(4), np.full(6, 220.0)))
    assert melody.to_notes(_track(f0)) == []
    assert melody.MELODY_CACHE_VERSION == 2


def test_long_different_note_keeps_neighbors_separate() -> None:
    f0 = np.full(200, 220.0)
    f0[80:100] = 440.0
    assert melody.to_notes(_track(f0)) == [
        melody.Note(0.0, 0.8, 57),
        melody.Note(0.8, 1.0, 69),
        melody.Note(1.0, 2.0, 57),
    ]


@pytest.mark.parametrize(("gap_frames", "expected_count"), [(4, 1), (5, 1), (10, 2)])
def test_silent_gap_merging(gap_frames: int, expected_count: int) -> None:
    f0 = np.full(200, 220.0)
    f0[70 : 70 + gap_frames] = 0
    notes = melody.to_notes(_track(f0))
    assert len(notes) == expected_count
    assert all(note.midi == 57 for note in notes)
    if expected_count == 1:
        assert notes[0] == melody.Note(0.0, 2.0, 57)


def test_silent_track_has_no_notes() -> None:
    assert melody.to_notes(_track(np.zeros(200))) == []


def test_synth_fundamental_and_key_change() -> None:
    length = audio.SAMPLE_RATE * 2
    notes = [melody.Note(0.0, 1.8, 69)]
    original = melody.synth(notes, length, 0, audio.SAMPLE_RATE)
    raised = melody.synth(notes, length, 2, audio.SAMPLE_RATE)
    assert original.shape == raised.shape == (length,)
    assert original.dtype == raised.dtype == np.float32
    region = slice(audio.SAMPLE_RATE // 4, 3 * audio.SAMPLE_RATE // 2)
    frequency = _fundamental(original[region], 440)
    raised_frequency = _fundamental(raised[region], 440 * 2 ** (2 / 12))
    assert frequency == pytest.approx(440, abs=0.1)
    assert 12 * np.log2(raised_frequency / frequency) == pytest.approx(2, abs=0.01)


def test_guide_level_is_relative_to_active_vocals() -> None:
    length = audio.SAMPLE_RATE * 2
    t = np.arange(length) / audio.SAMPLE_RATE
    vocal = (0.4 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)
    vocals = np.stack((vocal, vocal))
    notes = [melody.Note(0.2, 1.7, 57)]
    raw = melody.synth(notes, length, 0, audio.SAMPLE_RATE)
    active = np.abs(raw) > melody.ACTIVE_THRESHOLD
    guide = melody.guide_track(notes, vocals, 0, -6)
    assert guide.shape == vocals.shape and guide.dtype == np.float32
    np.testing.assert_array_equal(guide[0], guide[1])
    ratio = np.sqrt(np.mean(guide[0, active] ** 2)) / np.sqrt(np.mean(vocal[active] ** 2))
    assert ratio == pytest.approx(0.5, rel=0.01)


def test_guide_with_no_notes_or_silent_vocals_is_zero() -> None:
    vocals = np.ones((2, 44100), dtype=np.float32)
    for guide in (
        melody.guide_track([], vocals, 0, -6),
        melody.guide_track([melody.Note(0, 0.8, 69)], np.zeros_like(vocals), 0, -6),
    ):
        assert np.isfinite(guide).all()
        assert not guide.any()


def test_guide_matches_fixture_shared_with_practice_mode() -> None:
    """연습 모드(TS)의 가이드 합성이 같은 값과 비교한다(app/tests/practiceGuide.test.ts)."""
    path = Path(__file__).parent.parent / "app" / "tests" / "fixtures" / "guidePython.json"
    case = json.loads(path.read_text(encoding="utf-8"))
    rate, length, stride = case["sample_rate"], case["length"], case["stride"]
    assert rate == audio.SAMPLE_RATE
    notes = [melody.Note(*note) for note in case["notes"]]
    seconds = np.arange(length) / rate
    vocals = np.stack(
        (0.3 * np.sin(2 * np.pi * 200 * seconds), 0.1 * np.cos(2 * np.pi * 330 * seconds))
    ).astype(np.float32)
    for key in case["keys"]:
        synth = melody.synth(notes, length, key["semitones"], rate)
        track = melody.guide_track(notes, vocals, key["semitones"], 0.0)[0]
        np.testing.assert_allclose(synth[::stride], key["synth"], atol=1e-6)
        np.testing.assert_allclose(track[::stride], key["track"], atol=1e-6)
