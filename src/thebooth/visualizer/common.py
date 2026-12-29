"""비주얼라이저 칸의 자료형과 설정. 칸 자리는 `screen_layout`에 있고 그리기는 앱 화면이 한다."""

from __future__ import annotations

import sys
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Literal, NamedTuple

from thebooth.screen_layout import FULL, ScreenLayout

if TYPE_CHECKING:
    from thebooth.melody import Note
    from thebooth.visualizer.sound import VisualizerSound

# 작은 칸에도 들어가는 네모 칸 스타일
SmallStyle = Literal["ring", "spectrum", "ridge", "wave"]
SquareStyle = Literal["graph", "trail", "radar", "ring", "spectrum", "ridge", "wave"]
WideStyle = Literal["bars", "heat", "rhythm"]
SMALL_STYLES: tuple[SmallStyle, ...] = ("ring", "spectrum", "ridge", "wave")
SQUARE_STYLES: tuple[SquareStyle, ...] = ("graph", "trail", "radar", *SMALL_STYLES)
WIDE_STYLES: tuple[WideStyle, ...] = ("bars", "heat", "rhythm")

LEVEL_RATE = 20  # 보컬 음량을 초당 몇 번 재는지

# 소리를 그리는 칸이 따라갈 소리. 정하지 않으면 둘 다 따라간다.
SoundSource = Literal["vocals", "mr", "both"]
DEFAULT_SOURCE: SoundSource = "both"


class SlotSources(NamedTuple):
    """네모 칸마다 따라갈 소리."""

    square: SoundSource = DEFAULT_SOURCE
    second: SoundSource = DEFAULT_SOURCE
    third: SoundSource = DEFAULT_SOURCE
    fourth: SoundSource = DEFAULT_SOURCE

    @classmethod
    def chosen(
        cls,
        square: SoundSource | None,
        second: SoundSource | None,
        third: SoundSource | None,
        fourth: SoundSource | None,
    ) -> SlotSources:
        return cls(*(source or DEFAULT_SOURCE for source in (square, second, third, fourth)))


class Slots(NamedTuple):
    """칸마다 그릴 스타일. 끈 칸은 None이다.

    `second`는 칸을 나눈 레이아웃의 둘째 네모 칸, `third`·`fourth`는 작은 칸이다.
    """

    square: SquareStyle | None
    wide: WideStyle | None
    second: SquareStyle | None = None
    third: SmallStyle | None = None
    fourth: SmallStyle | None = None
    sources: SlotSources = SlotSources()

    @property
    def used(self) -> bool:
        return any(style is not None for style in (*self.squares, self.wide))

    @property
    def squares(self) -> tuple[SquareStyle | None, ...]:
        """네모 칸. `sources`와 같은 순서다."""
        return self.square, self.second, self.third, self.fourth

    @property
    def small(self) -> tuple[SmallStyle | None, SmallStyle | None]:
        return self.third, self.fourth

    @property
    def needs_levels(self) -> bool:
        return "radar" in (self.square, self.second) or self.wide == "heat"


@dataclass(frozen=True)
class Scene:
    """영상에 그릴 비주얼라이저. 칸마다 스타일을 고르고, 고르지 않은 칸은 None이다.

    `levels`는 보컬 음량(0~1)을 `LEVEL_RATE` 간격으로 잰 값이다. 비어 있으면 음표로 대신한다.
    `sound`는 칸이 따라갈 소리에서 잰 값이고, 그것을 그리는 스타일을 골랐을 때만 있다.
    """

    notes: list[Note]
    square: SquareStyle | None = None
    wide: WideStyle | None = None
    levels: tuple[float, ...] = ()
    second: SquareStyle | None = None
    layout: ScreenLayout = FULL
    small: tuple[SmallStyle | None, SmallStyle | None] = (None, None)
    sound: VisualizerSound | None = None
    sources: SlotSources = SlotSources()

    @property
    def slots(self) -> Slots:
        return Slots(self.square, self.wide, self.second, *self.small, self.sources)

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


SmallView = Literal["off", "ring", "spectrum", "ridge", "wave"]
SquareView = Literal["off", "graph", "trail", "radar", "ring", "spectrum", "ridge", "wave"]
WideView = Literal["off", "bars", "heat", "rhythm"]
VisualizerStyle = Literal["smooth", "dots", "rpg"]


BOTH_SOUNDS = SlotSources()
type SmallViews = tuple[SmallView | None, SmallView | None]


def uses_small_boxes(views: SmallViews) -> bool:
    return any(view is not None and view != "off" for view in views)


def slots(
    square_view: SquareView | None,
    wide_view: WideView | None,
    pitch_bars: bool | None,
    second_view: SquareView | None = None,
    layout: ScreenLayout = FULL,
    small_views: SmallViews = (None, None),
    sources: SlotSources = BOTH_SOUNDS,
) -> Slots:
    """설정의 칸별 스타일.

    고르지 않은 칸은 예전 '음정 막대' 설정을 따른다(켜져 있었으면 레이더와 막대). 둘째 네모 칸과
    작은 칸은 그 칸이 있는 레이아웃에서만 쓰고, 고르지 않으면 꺼 둔다.
    """
    square: SquareView = (
        square_view if square_view is not None else "radar" if pitch_bars else "off"
    )
    wide: WideView = wide_view if wide_view is not None else "bars" if pitch_bars else "off"
    second = second_view if layout.split is not None else None
    has_small = layout.split is not None and layout.split.small is not None
    third, fourth = small_views if has_small else (None, None)
    return Slots(
        None if square == "off" else square,
        None if wide == "off" else wide,
        None if second == "off" else second,
        None if third == "off" else third,
        None if fourth == "off" else fourth,
        sources,
    )
