"""분리 결과 자료형과 MR 조합. torch를 import하지 않아 CLI·캐시가 가볍게 쓸 수 있다."""

from dataclasses import dataclass
from typing import Literal

import numpy as np

from thebooth.audio import Audio

MrMethod = Literal["subtract", "stems"]


@dataclass(frozen=True)
class Stems:
    """분리 결과. `accompaniment`는 보컬 외 스템(드럼+베이스+other)의 합."""

    vocals: Audio
    accompaniment: Audio


def make_mr(mix: Audio, stems: Stems, method: MrMethod) -> Audio:
    """MR(반주) 만들기.

    - subtract: 원곡 − 보컬. 모델이 놓친 소리(잔향 등)가 MR에 남는다 — 기본값.
    - stems: 드럼+베이스+other 합. 더 깨끗할 수 있지만 모델이 만든 소리만 남는다.
    어느 쪽이 나은지는 실제 곡으로 비교할 것.
    """
    if method == "subtract":
        return np.asarray(mix - stems.vocals, dtype=np.float32)
    return stems.accompaniment
