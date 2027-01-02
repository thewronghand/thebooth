"""분리 결과 자료형과 MR 조합. torch를 import하지 않아 CLI·캐시가 가볍게 쓸 수 있다."""

from collections.abc import Collection
from dataclasses import dataclass
from typing import Literal

import numpy as np

from thebooth.audio import Audio

MrMethod = Literal["subtract", "stems"]
# 내보낼 소리. 둘 다 고르면 더해서 원곡처럼 들린다.
Track = Literal["mr", "vocals"]
TRACKS: tuple[Track, ...] = ("mr", "vocals")
MR_ONLY: tuple[Track, ...] = ("mr",)


@dataclass(frozen=True)
class Stems:
    """분리 결과. `accompaniment`는 모델이 낸 반주.

    htdemucs는 보컬 외 스템(드럼+베이스+other)의 합, 2스템 RoFormer는 반주 출력 그대로,
    보컬만 내는 RoFormer는 원곡 − 보컬.
    """

    vocals: Audio
    accompaniment: Audio


def make_mr(mix: Audio, stems: Stems, method: MrMethod) -> Audio:
    """MR(반주) 만들기.

    - stems: 모델이 낸 반주(`Stems.accompaniment`) — 기본값. 폭탄마 청취 비교에서 더 깨끗했다.
    - subtract: 원곡 − 보컬. 모델이 놓친 소리(잔향·보컬 잔여)까지 MR에 남는다.
    """
    if method == "subtract":
        return np.asarray(mix - stems.vocals, dtype=np.float32)
    return stems.accompaniment


def mix_tracks(mr: Audio, vocals: Audio, tracks: Collection[Track]) -> Audio:
    """고른 소리만 남긴다. 둘 다면 더한다."""
    if "vocals" not in tracks:
        return mr
    if "mr" not in tracks:
        return vocals
    return np.asarray(mr + vocals, dtype=np.float32)
