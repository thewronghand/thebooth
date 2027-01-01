"""비주얼라이저 칸의 자료형과 설정. 칸 자리는 `screen_layout`에 있고 그리기는 앱 화면이 한다."""

from __future__ import annotations

import sys
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Literal, NamedTuple, get_args

from thebooth.screen_layout import FULL, OutlineArea, ScreenLayout
from thebooth.tracker_color import TRACKER_SLOTS, TrackerPaint, TrackerSlot

if TYPE_CHECKING:
    from thebooth.melody import Note
    from thebooth.visualizer.sound import VisualizerSound

# 자기 바탕색과 색을 가진 그림. 앱의 `live/art/`가 그린다.
ArtStyle = Literal[
    "curtain",
    "kurage",
    "drift",
    "string",
    "ridge_print",
    "spectrum_ink",
    "vector",
    "glide",
    "polygraph",
    "radiant",
    "tracker",
    "plexus",
    "trace",
    "score",
    "flow",
    "starwords",
    "berries",
    "roots",
    "form",
    "constellation",
    "scatter",
    "tumbler",
    "halftone",
    "census",
    "isobar",
    "tally",
    "field_note",
    "thread",
    "unravel",
    "listening_score",
    "arcs",
    "ledger",
    "monotype",
    "keys",
]
# 작은 칸에도 들어가는 네모 칸 스타일
SmallStyle = Literal["ring", "spectrum", "ridge", "wave", ArtStyle]
SquareStyle = Literal["graph", "trail", "radar", SmallStyle]
WideStyle = Literal["bars", "heat", "rhythm"]
SMALL_STYLES: tuple[SmallStyle, ...] = get_args(SmallStyle)
SQUARE_STYLES: tuple[SquareStyle, ...] = get_args(SquareStyle)
WIDE_STYLES: tuple[WideStyle, ...] = get_args(WideStyle)
# 가사 글자를 그리는 스타일
WORD_STYLES: tuple[SquareStyle, ...] = ("starwords", "scatter", "tumbler")

# 가사 한 낱말: 부르기 시작하는 때, 끝나는 때, 글자, 몇째 줄인지
type LyricWord = tuple[float, float, str, int]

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
    fifth: SoundSource = DEFAULT_SOURCE
    sixth: SoundSource = DEFAULT_SOURCE

    @classmethod
    def chosen(
        cls,
        square: SoundSource | None,
        second: SoundSource | None,
        third: SoundSource | None,
        fourth: SoundSource | None,
        fifth: SoundSource | None,
        sixth: SoundSource | None = None,
    ) -> SlotSources:
        chosen = (square, second, third, fourth, fifth, sixth)
        return cls(*(source or DEFAULT_SOURCE for source in chosen))


type SmallStyles = tuple[SmallStyle | None, SmallStyle | None, SmallStyle | None, SmallStyle | None]


class Slots(NamedTuple):
    """칸마다 그릴 스타일. 끈 칸은 None이다.

    `second`는 칸을 나눈 레이아웃의 둘째 네모 칸, `third`부터 `sixth`까지는 작은 칸이다.
    `sixth`는 세로 레이아웃에만 있다.
    """

    square: SquareStyle | None
    wide: WideStyle | None
    second: SquareStyle | None = None
    third: SmallStyle | None = None
    fourth: SmallStyle | None = None
    fifth: SmallStyle | None = None
    sixth: SmallStyle | None = None
    sources: SlotSources = SlotSources()

    @property
    def used(self) -> bool:
        return any(style is not None for style in (*self.squares, self.wide))

    @property
    def squares(self) -> tuple[SquareStyle | None, ...]:
        """네모 칸. `sources`와 같은 순서다."""
        return self.square, self.second, *self.small

    @property
    def small(self) -> SmallStyles:
        return self.third, self.fourth, self.fifth, self.sixth

    @property
    def needs_levels(self) -> bool:
        return "radar" in (self.square, self.second) or self.wide == "heat"

    @property
    def needs_words(self) -> bool:
        return any(style in WORD_STYLES for style in self.squares)


def tracker_slots(slots: Slots | None) -> tuple[TrackerSlot, ...]:
    """트래커를 그리는 칸. 넣은 사진과 영상을 배경으로 깐다."""
    if slots is None:
        return ()
    drawn = zip(TRACKER_SLOTS, slots.squares, strict=True)
    return tuple(name for name, style in drawn if style == "tracker")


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
    small: SmallStyles = (None, None, None, None)
    sound: VisualizerSound | None = None
    sources: SlotSources = SlotSources()
    # 가사 글자를 그리는 스타일을 골랐을 때만 있다
    words: tuple[LyricWord, ...] = ()
    outlines_off: tuple[OutlineArea, ...] = ()
    trackers: TrackerPaint = field(default_factory=TrackerPaint)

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


type SmallView = Literal["off", SmallStyle]
type SquareView = Literal["off", SquareStyle]
WideView = Literal["off", "bars", "heat", "rhythm"]
CraftStyle = Literal["synth", "dither", "akira", "jelly", "riso"]
VisualizerStyle = Literal["smooth", "dots", "rpg", CraftStyle]
ScreenTheme = Literal["default", "terminal", "rpg", CraftStyle]
_DOTTED: frozenset[VisualizerStyle] = frozenset(("dots", "rpg", "dither"))


def drawn_in_dots(style: VisualizerStyle, dots: bool | None) -> bool:
    """도트로 그리는지. 정하지 않으면 테마를 따른다."""
    return style in _DOTTED if dots is None else dots


BOTH_SOUNDS = SlotSources()
# 앞에서부터 셋째 칸이다. 적지 않은 뒤쪽 칸은 고르지 않은 것과 같다.
type SmallViews = tuple[SmallView | None, ...]
NO_SMALL_VIEWS: SmallViews = ()


def uses_small_boxes(views: SmallViews) -> bool:
    return any(view is not None and view != "off" for view in views)


def slots(
    square_view: SquareView | None,
    wide_view: WideView | None,
    pitch_bars: bool | None,
    second_view: SquareView | None = None,
    layout: ScreenLayout = FULL,
    small_views: SmallViews = NO_SMALL_VIEWS,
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
    has_second = layout.split is not None and layout.split.second is not None
    second = second_view if has_second else None
    places = len(layout.split.small) if layout.split is not None else 0
    small = [None if view == "off" else view for view in small_views[:places]]
    third, fourth, fifth, sixth = small + [None] * (4 - len(small))
    return Slots(
        None if square == "off" else square,
        None if wide == "off" else wide,
        None if second == "off" else second,
        third,
        fourth,
        fifth,
        sixth,
        sources,
    )
