"""비주얼라이저 칸의 자료형·배치. 그리기는 앱 화면이 하고, 자막 배치와 내보내기가 이 값을 쓴다."""

from __future__ import annotations

import sys
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Literal

if TYPE_CHECKING:
    from thebooth.melody import Note

# (왼쪽, 위, 오른쪽, 아래)
Box = tuple[float, float, float, float]

SquareStyle = Literal["graph", "trail", "radar"]
WideStyle = Literal["bars", "heat", "rhythm"]
SQUARE_STYLES: tuple[SquareStyle, ...] = ("graph", "trail", "radar")
WIDE_STYLES: tuple[WideStyle, ...] = ("bars", "heat", "rhythm")

# 720p 기준 좌표. 세 줄 가사의 아래쪽 자막 박스가 589에서 끝나므로 길쭉한 칸은 그 아래에 둔다.
# 네모난 칸은 왼쪽 아래에서 가사 옆으로 올라간다.
PANEL_BOTTOM = 708.0
SQUARE: Box = (40.0, 448.0, 300.0, PANEL_BOTTOM)
WIDE_TOP, WIDE_RIGHT = 598.0, 1240.0
WIDE_LEFT_ALONE = 40.0
GAP = 16.0
LEVEL_RATE = 20  # 보컬 음량을 초당 몇 번 재는지


@dataclass(frozen=True)
class Scene:
    """영상에 그릴 비주얼라이저. 칸마다 스타일을 고르고, 고르지 않은 칸은 None이다.

    `levels`는 보컬 음량(0~1)을 `LEVEL_RATE` 간격으로 잰 값이다. 비어 있으면 음표로 대신한다.
    """

    notes: list[Note]
    square: SquareStyle | None = None
    wide: WideStyle | None = None
    levels: tuple[float, ...] = ()

    @property
    def visible(self) -> bool:
        return bool(self.notes) and (self.square is not None or self.wide is not None)


def wide_box(square: bool) -> Box:
    left = SQUARE[2] + GAP if square else WIDE_LEFT_ALONE
    return (left, WIDE_TOP, WIDE_RIGHT, PANEL_BOTTOM)


def mono_font() -> str:
    if sys.platform == "darwin":
        return "Menlo"
    if sys.platform == "win32":
        return "Consolas"
    return "DejaVu Sans Mono"


def transpose(notes: list[Note], semitones: int) -> list[Note]:
    """부르는 키의 음이름이 나오도록 음표를 옮긴다."""
    return [replace(note, midi=note.midi + semitones) for note in notes]


SquareView = Literal["off", "graph", "trail", "radar"]
WideView = Literal["off", "bars", "heat", "rhythm"]
VisualizerStyle = Literal["smooth", "dots", "rpg"]


def slots(
    square_view: SquareView | None, wide_view: WideView | None, pitch_bars: bool | None
) -> tuple[SquareStyle | None, WideStyle | None]:
    """설정의 칸별 스타일.

    고르지 않은 칸은 예전 '음정 막대' 설정을 따른다(켜져 있었으면 레이더와 막대).
    """
    square: SquareView = (
        square_view if square_view is not None else "radar" if pitch_bars else "off"
    )
    wide: WideView = wide_view if wide_view is not None else "bars" if pitch_bars else "off"
    return (None if square == "off" else square), (None if wide == "off" else wide)


def needs_levels(square: SquareStyle | None, wide: WideStyle | None) -> bool:
    return square == "radar" or wide == "heat"
