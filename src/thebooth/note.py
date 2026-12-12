"""음표 자료형. 무거운 의존성이 없어 비주얼라이저를 그리는 프로세스가 가볍게 읽는다."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Note:
    start: float
    end: float
    midi: int
