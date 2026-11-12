"""최종 키 계산: 남/여 전환 + 반음 단계. CLI와 이후 사이드카가 같이 쓴다."""

from typing import Literal

from thebooth.audio import MAX_SEMITONES
from thebooth.validation import option_value

GenderSwitch = Literal["m2f", "f2m"]

# TJ 남녀음정 기능의 전환량. 자료가 엇갈린다(나무위키 현행 ±5, 다른 판 ±7, 곡별 기준 키 차 존재).
# 매장 반주기에서 남/여 버튼 표시값을 확인해 확정하기 전까지 5로 둔다 (기획 문서 결정 기록).
GENDER_SHIFT_SEMITONES = 5

_LABEL: dict[GenderSwitch, str] = {"m2f": "남→여", "f2m": "여→남"}


def gender_shift(gender: GenderSwitch | None) -> int:
    if gender is None:
        return 0
    if gender == "m2f":
        return GENDER_SHIFT_SEMITONES
    if gender == "f2m":
        return -GENDER_SHIFT_SEMITONES
    raise ValueError(f"남/여 전환은 m2f 또는 f2m이어야 합니다: {option_value(gender)}")


def total_semitones(gender: GenderSwitch | None, steps: int) -> int:
    """남/여 전환량 + `steps`. 합계가 ±12를 넘으면 ValueError."""
    total = gender_shift(gender) + steps
    if not -MAX_SEMITONES <= total <= MAX_SEMITONES:
        raise ValueError(
            f"남/여 전환({gender_shift(gender):+d})과 키({steps:+d})를 합친 {total:+d}반음이 "
            f"±{MAX_SEMITONES}를 넘습니다"
        )
    return total


def describe(gender: GenderSwitch | None, steps: int) -> str:
    """사용자에게 보일 키 설명. 예: `남→여 +5, 키 -1 → +4반음`, `키 -2반음`."""
    total = total_semitones(gender, steps)
    if gender is None:
        return f"키 {total:+d}반음"
    return f"{_LABEL[gender]} {gender_shift(gender):+d}, 키 {steps:+d} → {total:+d}반음"
