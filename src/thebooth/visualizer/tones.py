"""반주에서 들리는 음. 여러 음이 겹친 소리라 어림한 값이고, 음을 그리는 그림에만 쓴다."""

from __future__ import annotations

import numpy as np

from thebooth.audio import SAMPLE_RATE

# 시작, 끝, 높이(MIDI)
type SoundTone = tuple[float, float, int]

_RATE = 22050
_HOP = 512
_LOWEST_MIDI = 28
_PITCHES = 68
_FLOOR_DB = -30.0
_SILENT_DB = -80.0
# 배음이 아래 음보다 이만큼 작으면 따로 울린 음이 아니다(반음 차이, 비율)
_OVERTONES = ((12, 0.55), (19, 0.4), (24, 0.3), (28, 0.2))
_SMOOTH = 5  # 이보다 짧은 끊김과 소리는 버린다(프레임)
_SHORTEST = 4
_RISE_DB = 5.0  # 이어진 음이 이만큼 커지면 다시 친 음이다

type _Loudness = np.ndarray[tuple[int, int], np.dtype[np.float64]]


def _loudness(mono: np.ndarray[tuple[int], np.dtype[np.float32]]) -> _Loudness:
    import librosa

    low = librosa.resample(mono, orig_sr=SAMPLE_RATE, target_sr=_RATE)
    bins = librosa.cqt(
        low, sr=_RATE, hop_length=_HOP, fmin=librosa.midi_to_hz(_LOWEST_MIDI), n_bins=_PITCHES
    )
    size = np.abs(bins)
    return np.asarray(librosa.amplitude_to_db(size, ref=float(size.max())), dtype=float)


def _heard(loud: _Loudness) -> np.ndarray[tuple[int, int], np.dtype[np.bool_]]:
    clean = loud.copy()
    size = 10 ** (loud / 20)
    for step, ratio in _OVERTONES:
        overtone = size[step:] < ratio * size[:-step]
        clean[step:][overtone] = _SILENT_DB
    peak = (loud[1:-1] >= loud[:-2]) & (loud[1:-1] >= loud[2:])
    clean[1:-1][~peak] = _SILENT_DB
    return clean > _FLOOR_DB


def _strikes(loud: np.ndarray[tuple[int], np.dtype[np.float64]]) -> list[int]:
    """이어진 소리에서 음이 시작하는 자리."""
    starts = [0]
    for spot in range(_SHORTEST, len(loud) - 3):
        again = loud[spot] - loud[spot - 3] > _RISE_DB
        if (
            again
            and loud[spot] >= loud[spot - 2 : spot + 3].max()
            and spot - starts[-1] >= _SHORTEST
        ):
            starts.append(spot)
    return starts


def find_tones(mono: np.ndarray[tuple[int], np.dtype[np.float32]]) -> list[SoundTone]:
    from scipy.ndimage import median_filter

    loud = _loudness(mono)
    heard = _heard(loud)
    frame = _HOP / _RATE
    found: list[SoundTone] = []
    for pitch in range(_PITCHES):
        steady = median_filter(heard[pitch].astype(np.int8), _SMOOTH)
        edges = np.diff(np.pad(steady, 1))
        spans = zip(np.flatnonzero(edges == 1), np.flatnonzero(edges == -1), strict=True)
        for begin, end in spans:
            starts = [int(begin) + spot for spot in _strikes(loud[pitch, begin:end])]
            for start, stop in zip(starts, [*starts[1:], int(end)], strict=True):
                found.append(
                    (round(start * frame, 3), round(stop * frame, 3), pitch + _LOWEST_MIDI)
                )
    return sorted(found)
