"""비주얼라이저 칸의 자료형과 설정. 칸 자리는 `screen_layout`에 있고 그리기는 앱 화면이 한다."""

from __future__ import annotations

import sys
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Literal, NamedTuple

from thebooth.screen_layout import FULL, ScreenLayout

if TYPE_CHECKING:
    from thebooth.melody import Note

SquareStyle = Literal["graph", "trail", "radar"]
WideStyle = Literal["bars", "heat", "rhythm"]
SQUARE_STYLES: tuple[SquareStyle, ...] = ("graph", "trail", "radar")
WIDE_STYLES: tuple[WideStyle, ...] = ("bars", "heat", "rhythm")

LEVEL_RATE = 20  # 보컬 음량을 초당 몇 번 재는지


class Slots(NamedTuple):
    """칸마다 그릴 스타일. 끈 칸은 None이다. `second`는 칸을 나눈 레이아웃의 둘째 네모 칸이다."""

    square: SquareStyle | None
    wide: WideStyle | None
    second: SquareStyle | None = None

    @property
    def used(self) -> bool:
        return any(style is not None for style in self)

    @property
    def needs_levels(self) -> bool:
        return "radar" in (self.square, self.second) or self.wide == "heat"


@dataclass(frozen=True)
class Scene:
    """영상에 그릴 비주얼라이저. 칸마다 스타일을 고르고, 고르지 않은 칸은 None이다.

    `levels`는 보컬 음량(0~1)을 `LEVEL_RATE` 간격으로 잰 값이다. 비어 있으면 음표로 대신한다.
    """

    notes: list[Note]
    square: SquareStyle | None = None
    wide: WideStyle | None = None
    levels: tuple[float, ...] = ()
    second: SquareStyle | None = None
    layout: ScreenLayout = FULL

    @property
    def slots(self) -> Slots:
        return Slots(self.square, self.wide, self.second)

    @property
    def visible(self) -> bool:
        return bool(self.notes) and self.slots.used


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
    square_view: SquareView | None,
    wide_view: WideView | None,
    pitch_bars: bool | None,
    second_view: SquareView | None = None,
    layout: ScreenLayout = FULL,
) -> Slots:
    """설정의 칸별 스타일.

    고르지 않은 칸은 예전 '음정 막대' 설정을 따른다(켜져 있었으면 레이더와 막대). 둘째 네모 칸은
    그 칸이 있는 레이아웃에서만 쓰고, 고르지 않으면 꺼 둔다.
    """
    square: SquareView = (
        square_view if square_view is not None else "radar" if pitch_bars else "off"
    )
    wide: WideView = wide_view if wide_view is not None else "bars" if pitch_bars else "off"
    second = second_view if layout.split is not None else None
    return Slots(
        None if square == "off" else square,
        None if wide == "off" else wide,
        None if second == "off" else second,
    )
