"""비주얼라이저 스타일들이 함께 쓰는 자료형·배치·음표 계산."""

from __future__ import annotations

import math
import statistics
import sys
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Literal

from thebooth.video_options import alpha
from thebooth.visualizer.canvas import Box, Canvas, Span, rect
from thebooth.visualizer.palette import EDGE, PANEL

if TYPE_CHECKING:
    from thebooth.melody import Note
    from thebooth.tone import Paints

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
FADE_MS = 200
MIN_PANEL_OPACITY = 85  # 밝고 복잡한 배경에서도 선과 글자가 읽히게 하는 바탕 최소 불투명도

NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
INTERVALS = ("", "m2", "M2", "m3", "M3", "P4", "TT", "P5", "m6", "M6", "m7", "M7", "P8")
LEVEL_RATE = 20  # 보컬 음량을 초당 몇 번 재는지
HOLD_SECONDS = 0.25  # 이보다 짧은 틈에서는 지금 음 표시를 끄지 않는다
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


def held(notes: list[Note]) -> list[tuple[float, float, int]]:
    """지금 음 표시가 켜져 있는 (시작, 끝, midi). 짧은 틈은 앞 음이 이어서 채운다."""
    result: list[tuple[float, float, int]] = []
    for index, note in enumerate(notes):
        end = max(note.end, note.start + MIN_NOW_SECONDS)
        if index + 1 < len(notes):
            following = notes[index + 1].start
            if following < end or following - note.end < HOLD_SECONDS:
                end = following
        if end > note.start:
            result.append((note.start, end, note.midi))
    return result


def spans(intervals: list[Span], join: float) -> list[Span]:
    """`join`초보다 짧은 빈틈은 이어 붙인다."""
    joined: list[Span] = []
    for start, end in sorted(intervals):
        if joined and start - joined[-1][1] < join:
            joined[-1] = (joined[-1][0], max(joined[-1][1], end))
        else:
            joined.append((start, end))
    return joined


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


def panel(canvas: Canvas, span: Span, box: Box, opacity: int) -> None:
    """칸의 바탕과 테두리. 바탕은 자막 박스 불투명도를 따르되 `MIN_PANEL_OPACITY`보다 옅지 않다."""
    left, top, right, bottom = box
    width, height = right - left, bottom - top
    fade = f"\\fad({FADE_MS},{FADE_MS})"
    solid = alpha(max(opacity, MIN_PANEL_OPACITY))
    fill: Paints = {tone: (value, solid) for tone, value in PANEL.items()}
    canvas.shape("VIZPANEL", span, (left, top), fill, rect(0, 0, width, height), fade)
    canvas.shape(
        "VIZPANEL",
        span,
        (left, top),
        EDGE,
        " ".join(
            (
                rect(0, 0, width, 1),
                rect(0, height - 1, width, 1),
                rect(0, 1, 1, height - 2),
                rect(width - 1, 1, 1, height - 2),
            )
        ),
        fade,
    )


def fade_tag() -> str:
    return f"\\fad({FADE_MS},{FADE_MS})"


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
