"""비주얼라이저 스타일들이 함께 쓰는 자료형·배치·음표 계산."""

from __future__ import annotations

import bisect
import math
import statistics
import sys
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Literal, NamedTuple

if TYPE_CHECKING:
    from thebooth.melody import Note

# (왼쪽, 위, 오른쪽, 아래)
Box = tuple[float, float, float, float]
Span = tuple[float, float]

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
FADE_SECONDS = 0.2
SPAN_JOIN_SECONDS = 1.0
MIN_PANEL_OPACITY = 85  # 밝고 복잡한 배경에서도 선과 글자가 읽히게 하는 바탕 최소 불투명도

NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
INTERVALS = ("", "m2", "M2", "m3", "M3", "P4", "TT", "P5", "m6", "M6", "m7", "M7", "P8")
LEVEL_RATE = 20  # 보컬 음량을 초당 몇 번 재는지
HOLD_SECONDS = 0.25  # 이보다 짧은 틈에서는 지금 음 표시를 끄지 않는다
LINGER_SECONDS = 2.0  # 음 하나를 보여 주는 스타일에서 쉼 동안 앞 음을 붙잡아 두는 최대 시간
MIN_NOW_SECONDS = 0.12
MIN_SEMITONES = 12  # 음역이 좁은 곡에서 반음 차이가 과장되지 않게 하는 최소 범위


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


class Held(NamedTuple):
    """지금 음 표시가 켜져 있는 구간과 그 음표의 순번(`order`)."""

    start: float
    end: float
    midi: int
    order: int


def wide_box(square: bool) -> Box:
    left = SQUARE[2] + GAP if square else WIDE_LEFT_ALONE
    return (left, WIDE_TOP, WIDE_RIGHT, PANEL_BOTTOM)


def mono_font() -> str:
    if sys.platform == "darwin":
        return "Menlo"
    if sys.platform == "win32":
        return "Consolas"
    return "DejaVu Sans Mono"


def note_name(midi: int) -> str:
    return f"{NAMES[midi % 12]}{midi // 12 - 1}"


def transpose(notes: list[Note], semitones: int) -> list[Note]:
    """부르는 키의 음이름이 나오도록 음표를 옮긴다."""
    return [replace(note, midi=note.midi + semitones) for note in notes]


def note_range(notes: list[Note]) -> tuple[float, float]:
    """잘못 잡힌 음 몇 개가 전체 높이를 누르지 않게 위아래 2%는 끝에 붙인다."""
    midi = sorted(note.midi for note in notes)
    last = len(midi) - 1
    low, high = float(midi[math.floor(last * 0.02)]), float(midi[math.ceil(last * 0.98)])
    missing = MIN_SEMITONES - (high - low)
    return (low - missing / 2, high + missing / 2) if missing > 0 else (low, high)


def held(notes: list[Note], linger: float = 0.0) -> list[Held]:
    """지금 음 표시가 켜져 있는 구간. 짧은 틈은 앞 음이 이어서 채운다.

    `linger`초를 주면 음이 끝난 뒤에도 다음 음이 오거나 `linger`초가 지날 때까지
    앞 음을 지금 음으로 둔다.
    """
    result: list[Held] = []
    for index, note in enumerate(notes):
        end = max(note.end, note.start + MIN_NOW_SECONDS)
        following = notes[index + 1].start if index + 1 < len(notes) else math.inf
        if following < end or following - note.end < HOLD_SECONDS:
            end = following
        else:
            end = max(end, min(following, note.end + linger))
        if end > note.start:
            result.append(Held(note.start, end, note.midi, index))
    return result


class Timeline:
    """`held` 구간을 시각으로 찾는다."""

    def __init__(self, entries: list[Held]) -> None:
        self.entries = entries
        self.starts = [entry.start for entry in entries]

    def position(self, moment: float) -> int | None:
        """`moment`에 켜져 있는 항목의 순번."""
        index = bisect.bisect_right(self.starts, moment) - 1
        if index >= 0 and moment < self.entries[index].end:
            return index
        return None


def spans(intervals: list[Span], join: float = SPAN_JOIN_SECONDS) -> list[Span]:
    """`join`초보다 짧은 빈틈은 이어 붙인다."""
    joined: list[Span] = []
    for start, end in sorted(intervals):
        if joined and start - joined[-1][1] < join:
            joined[-1] = (joined[-1][0], max(joined[-1][1], end))
        else:
            joined.append((start, end))
    return joined


def visible_spans(notes: list[Note], lead: float, trail: float) -> list[Span]:
    """칸이 보이는 구간. 음표 앞뒤로 여유를 두고, 짧은 쉼은 이어 붙인다."""
    return spans([(max(0.0, note.start - lead), note.end + trail) for note in notes])


def span_fade(visible: list[Span], moment: float) -> float:
    """칸 전체의 진하기(0~1). 보이기 시작하고 끝날 때 `FADE_SECONDS` 동안 바뀐다."""
    index = bisect.bisect_right(visible, (moment, math.inf)) - 1
    if index < 0:
        return 0.0
    start, end = visible[index]
    if moment > end:
        return 0.0
    return max(0.0, min(1.0, (moment - start) / FADE_SECONDS, (end - moment) / FADE_SECONDS))


def level_at(scene: Scene, moment: float) -> float:
    """그 순간의 보컬 음량(0~1). 음량을 모르면 부르는 중이면 0.7, 아니면 0."""
    if scene.levels:
        index = int(moment * LEVEL_RATE)
        return scene.levels[index] if 0 <= index < len(scene.levels) else 0.0
    return 0.7 if any(note.start <= moment < note.end for note in scene.notes) else 0.0


def step_text(previous: int | None, midi: int) -> str:
    change = 0 if previous is None else midi - previous
    if change == 0:
        return "—"
    interval = f" · {INTERVALS[abs(change)]}" if abs(change) < len(INTERVALS) else ""
    return f"{change:+d}{interval} {'▲' if change > 0 else '▼'}"


def tempo(notes: list[Note]) -> int | None:
    """음표 시작 간격의 중앙값으로 어림잡은 빠르기(BPM). 70~180 사이로 접는다."""
    gaps = [
        after.start - before.start
        for before, after in zip(notes, notes[1:], strict=False)
        if 0.12 <= after.start - before.start <= 1.5
    ]
    if len(gaps) < 4:
        return None
    bpm = 60 / statistics.median(gaps)
    while bpm < 70:
        bpm *= 2
    while bpm >= 180:
        bpm /= 2
    return round(bpm)


SquareView = Literal["off", "graph", "trail", "radar"]
WideView = Literal["off", "bars", "heat", "rhythm"]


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
