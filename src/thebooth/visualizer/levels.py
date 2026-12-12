"""보컬 음량(0~1)을 `LEVEL_RATE` 간격으로 잰다. 히트맵과 레이더의 음량 막대가 쓴다."""

from __future__ import annotations

import numpy as np

from thebooth.audio import SAMPLE_RATE, Audio
from thebooth.visualizer.common import LEVEL_RATE

FLOOR_DB = -60.0  # 이보다 작으면 소리가 없는 것으로 본다
RANGE_DB = 30.0  # 큰 소리(상위 5%)에서 이만큼 작으면 0


def vocal_levels(vocals: Audio, sample_rate: int = SAMPLE_RATE) -> tuple[float, ...]:
    frame = sample_rate // LEVEL_RATE
    mono = np.asarray(vocals, dtype=np.float32).mean(axis=0)
    count = mono.shape[0] // frame
    if count == 0:
        return ()
    frames = mono[: count * frame].reshape(count, frame)
    rms = np.sqrt(np.mean(np.square(frames, dtype=np.float64), axis=1))
    db = 20 * np.log10(rms + 1e-9)
    voiced = db[db > FLOOR_DB]
    if voiced.size == 0:
        return tuple(0.0 for _ in range(count))
    loud = float(np.percentile(voiced, 95))
    levels = np.clip((db - loud) / RANGE_DB + 1, 0.0, 1.0)
    levels[db <= FLOOR_DB] = 0.0
    return tuple(round(float(value), 3) for value in levels)
