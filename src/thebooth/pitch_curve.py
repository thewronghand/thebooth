"""평탄화하기 전의 음높이와 소리가 새로 시작하는 정도. 평탄화는 늘 여기서 다시 계산한다."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from itertools import pairwise

import numpy as np
import numpy.typing as npt
from scipy.signal import stft

from thebooth.audio import Audio
from thebooth.melody import MIN_SYLLABLE_FRAMES
from thebooth.pitch import F0_HOP, F0_SAMPLE_RATE, F0Track, _mono16

ATTACK_MAX = 100
WINDOW = 512
BAND_COUNT = 24
RISE_FRAMES = 3
LOUD_PERCENTILE = 99
# 정렬 시각과 실제로 소리가 새로 시작하는 자리의 차이로 보는 범위(10ms 프레임)
SNAP_FRAMES = 8
# 정렬 시각에서 한 프레임 멀어질 때마다 줄이는 점수
SNAP_FALLOFF = 0.04


@dataclass(frozen=True, eq=False)
class PitchCurve:
    """10ms마다의 음높이(Hz, 0은 무성)와 소리가 새로 시작하는 정도(0~`ATTACK_MAX`)."""

    f0: npt.NDArray[np.float32]
    attack: npt.NDArray[np.int64]

    @property
    def track(self) -> F0Track:
        return F0Track(self.f0)

    def syllable_frames(self, starts: Sequence[float]) -> list[int]:
        """음절 시각을 가까이에서 소리가 가장 뚜렷하게 새로 시작하는 프레임으로 옮긴다."""
        length = len(self.f0)
        centers = sorted({round(start / self.track.hop_seconds) for start in starts})
        # 앞뒤 음절과의 가운데에서 떨어져 있어야 옮긴 두 자리 사이가 나눌 수 있는 길이로 남는다.
        middles = [(a + b) // 2 for a, b in pairwise(centers)]
        apart = MIN_SYLLABLE_FRAMES // 2
        found: list[int] = []
        for center, before, after in zip(
            centers, [-SNAP_FRAMES, *middles], [*middles, length + SNAP_FRAMES], strict=False
        ):
            low = max(0, center - SNAP_FRAMES, min(center, before + 1 + apart))
            high = min(length, center + SNAP_FRAMES + 1, max(center, after - apart) + 1)
            if low >= high:
                continue
            distance = np.abs(np.arange(low, high) - center)
            scores = self.attack[low:high] * (1 - SNAP_FALLOFF * distance)
            best = np.flatnonzero(scores == scores.max())
            found.append(low + int(best[distance[best].argmin()]))
        return found


def _attack(mono: npt.NDArray[np.float32], length: int) -> npt.NDArray[np.int64]:
    if len(mono) < WINDOW or not length:
        return np.zeros(length, dtype=np.int64)
    _, _, spectrum = stft(mono, F0_SAMPLE_RATE, nperseg=WINDOW, noverlap=WINDOW - F0_HOP)
    loudness = np.log1p(200 * np.abs(spectrum))
    edges = np.geomspace(4, 200, BAND_COUNT + 1).astype(int)
    bands = np.stack(
        [loudness[a : b + 1].mean(axis=0) for a, b in zip(edges, edges[1:], strict=False)]
    )
    rise = np.maximum(0, bands[:, RISE_FRAMES:] - bands[:, :-RISE_FRAMES]).sum(axis=0)
    # 차이는 두 프레임 사이의 값이라 가운데 프레임에 놓는다.
    result = np.zeros(length)
    before = (RISE_FRAMES + 1) // 2
    count = min(len(rise), length - before)
    result[before : before + count] = rise[:count]
    top = float(np.percentile(result, LOUD_PERCENTILE))
    if top <= 0:
        return np.zeros(length, dtype=np.int64)
    return np.asarray(np.rint(np.minimum(result / top, 1) * ATTACK_MAX), dtype=np.int64)


def measure(track: F0Track, vocals: Audio) -> PitchCurve:
    """저장했다 읽어도 같은 음표가 나오도록 저장하는 자릿수로 맞춘다."""
    return PitchCurve(
        np.round(track.f0, 1).astype(np.float32), _attack(_mono16(vocals), len(track.f0))
    )


def to_json(curve: PitchCurve) -> dict[str, list[float] | list[int]]:
    return {"f0": [round(float(hz), 1) for hz in curve.f0], "attack": curve.attack.tolist()}


def from_json(raw: object) -> PitchCurve | None:
    if not isinstance(raw, dict):
        return None
    f0, attack = raw.get("f0"), raw.get("attack")
    if not isinstance(f0, list) or not isinstance(attack, list) or len(f0) != len(attack):
        return None
    if any(type(hz) not in (int, float) or not 0 <= hz <= 20000 for hz in f0):
        return None
    if any(type(level) is not int or not 0 <= level <= ATTACK_MAX for level in attack):
        return None
    return PitchCurve(np.array(f0, dtype=np.float32), np.array(attack, dtype=np.int64))
