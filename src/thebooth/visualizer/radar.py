"""네모난 칸: 레이더. 음이름 열두 방향에 최근 음을 점으로 찍고 선으로 잇는다.

점이 가운데서 떨어진 거리는 음높이(곡 음역 안에서)다. 지금 음을 가리키는 바늘은 음이 바뀌면
새 자리로 짧게 미끄러진다. 오른쪽은 보컬 음량 막대, 아래는 지금 음의 수치(음이름·주파수·음정 차·
선율 방향·빠르기)다.
"""

from __future__ import annotations

import bisect
import math
from typing import TYPE_CHECKING

import skia

from thebooth.visualizer.common import (
    LEVEL_RATE,
    LINGER_SECONDS,
    NAMES,
    Box,
    Scene,
    Timeline,
    held,
    level_at,
    note_name,
    note_range,
    step_text,
    tempo,
    visible_spans,
)
from thebooth.visualizer.palette import GRID, INK, LABEL, NOW, SUNG, UPCOMING, faded
from thebooth.visualizer.slot import Slot

if TYPE_CHECKING:
    from thebooth.tone import Paints
    from thebooth.visualizer.draw import Look

RADIUS = 76.0
CENTER = (100.0, 104.0)  # 칸 기준
RECENT = 8  # 잇는 최근 음 개수
METER_RIGHT, METER_BOTTOM = 26.0, 178.0  # 칸 오른쪽·위에서
METER_CELLS, METER_STEP = 16, 9.4
CELL_WIDTH, CELL_HEIGHT = 9.0, 6.0
PEAK_CELLS = 3
READOUT_TOP = 202.0
LEAD_SECONDS, TRAIL_SECONDS = 1.5, 1.5
TREND_NOTES = 4
PACE_SECONDS = 4.0
GLIDE_SECONDS = 0.1  # 바늘이 새 음으로 옮겨 가는 시간
RISE, FALL = 1.0, 0.18  # 음량 막대가 따라가는 정도(올라갈 땐 바로, 내려갈 땐 천천히)
# 최근 음 선의 진하기 단계(오래된 것부터)
AGES = (0xC8, 0x90, 0x50)
LABELS = ("NOTE", "FREQ", "STEP", "LINE", "PACE")

Point = tuple[float, float]


def _angle(midi: int) -> float:
    """C가 12시, 반음마다 30도(시계 방향)."""
    return -math.pi / 2 + (midi % 12) * math.pi / 6


def smoothed(scene: Scene, visible: list[tuple[float, float]]) -> list[float]:
    """음량 막대 높이(0~1)를 `LEVEL_RATE` 간격으로. 보이는 구간이 시작할 때마다 0부터 오른다."""
    count = math.ceil(max((end for _, end in visible), default=0.0) * LEVEL_RATE) + 1
    result = [0.0] * count
    for begin, end in visible:
        smooth = 0.0
        for index in range(
            math.floor(begin * LEVEL_RATE), min(count, math.ceil(end * LEVEL_RATE) + 1)
        ):
            target = level_at(scene, index / LEVEL_RATE)
            smooth = target if target > smooth else smooth * (1 - FALL) + target * FALL
            result[index] = smooth
    return result


def _trend(recent: list[int]) -> str:
    if len(recent) < 2 or recent[-1] == recent[0]:
        return "LEVEL"
    return "ASCENDING" if recent[-1] > recent[0] else "DESCENDING"


class Radar(Slot):
    def __init__(self, scene: Scene, box: Box, look: Look) -> None:
        super().__init__(scene, box, look, visible_spans(scene.notes, LEAD_SECONDS, TRAIL_SECONDS))
        self.low, self.high = note_range(scene.notes)
        self.center = (box[0] + CENTER[0], box[1] + CENTER[1])
        self.meter = (box[2] - METER_RIGHT, box[1] + METER_BOTTOM)
        self.timeline = Timeline(held(scene.notes, LINGER_SECONDS))
        self.bpm = tempo(scene.notes)
        self.starts = [note.start for note in scene.notes]
        self.levels = smoothed(scene, self.spans)

    def point(self, midi: int) -> Point:
        depth = 0.3 + 0.65 * (min(max(midi, self.low), self.high) - self.low) / max(
            self.high - self.low, 1
        )
        cx, cy = self.center
        return cx + math.cos(_angle(midi)) * RADIUS * depth, cy + math.sin(
            _angle(midi)
        ) * RADIUS * depth

    def _label_at(self, index: int) -> Point:
        cx, cy = self.center
        return (
            cx + math.cos(_angle(index)) * (RADIUS + 13),
            cy + math.sin(_angle(index)) * (RADIUS + 13),
        )

    def _readout(self, index: int) -> Point:
        """두 칸씩 세 줄. 마지막 PACE는 한 줄을 다 쓴다."""
        column, row = index % 2, index // 2
        return self.box[0] + 14 + column * 124, self.box[1] + READOUT_TOP + row * 20

    def paint(self, canvas: skia.Canvas, moment: float) -> None:
        self._frame(canvas, moment)
        self._meter(canvas, moment)
        position = self.timeline.position(moment)
        if position is not None:
            self._now(canvas, moment, position)

    def _frame(self, canvas: skia.Canvas, moment: float) -> None:
        look = self.look
        cx, cy = self.center
        rings = look.stroke(faded(GRID, 0xD0), moment, 1.1)
        for k in (1, 2 / 3, 1 / 3):
            canvas.drawCircle(cx, cy, RADIUS * k, rings)
        spokes = skia.Path()
        for i in range(12):
            spokes.moveTo(cx, cy)
            spokes.lineTo(cx + math.cos(_angle(i)) * RADIUS, cy + math.sin(_angle(i)) * RADIUS)
        canvas.drawPath(
            spokes, look.stroke(faded(GRID, 0xE0), moment, 1.0, cap=skia.Paint.kButt_Cap)
        )
        for i, name in enumerate(NAMES):
            look.text(canvas, self._label_at(i), 11, faded(LABEL, 0x50), name, moment, anchor=5)
        self._cells(canvas, METER_CELLS, look.fill(faded(GRID, 0xD8), moment))
        for index, label in enumerate(LABELS):
            look.text(canvas, self._readout(index), 10.5, faded(LABEL, 0x40), label, moment)

    def _cells(self, canvas: skia.Canvas, count: int, paint: skia.Paint, first: int = 0) -> None:
        x, bottom = self.meter
        for i in range(first, count):
            canvas.drawRect(
                skia.Rect.MakeXYWH(x, bottom - i * METER_STEP, CELL_WIDTH, CELL_HEIGHT), paint
            )

    def _meter(self, canvas: skia.Canvas, moment: float) -> None:
        """켜진 높이만큼 칸을 밝힌다. 음량 사이를 이어 부드럽게 오르내린다."""
        spot = moment * LEVEL_RATE
        index = math.floor(spot)
        if index + 1 >= len(self.levels):
            return
        level = self.levels[index] + (self.levels[index + 1] - self.levels[index]) * (spot - index)
        if level <= 0:
            return
        x, bottom = self.meter
        top = bottom + CELL_HEIGHT - level * METER_CELLS * METER_STEP
        canvas.save()
        canvas.clipRect(
            skia.Rect.MakeLTRB(x - 1, top, x + CELL_WIDTH + 1, bottom + CELL_HEIGHT + 1)
        )
        self._cells(canvas, METER_CELLS - PEAK_CELLS, self.look.fill(SUNG, moment))
        self._cells(canvas, METER_CELLS, self.look.fill(INK, moment), METER_CELLS - PEAK_CELLS)
        canvas.restore()

    def _needle(self, moment: float, position: int) -> Point:
        entries = self.timeline.entries
        entry = entries[position]
        target = self.point(entry.midi)
        if position == 0 or moment - entry.start >= GLIDE_SECONDS:
            return target
        source = self.point(entries[position - 1].midi)
        done = (moment - entry.start) / GLIDE_SECONDS
        ease = 1 - (1 - done) ** 3
        return source[0] + (target[0] - source[0]) * ease, source[1] + (
            target[1] - source[1]
        ) * ease

    def _now(self, canvas: skia.Canvas, moment: float, position: int) -> None:
        look = self.look
        entries = self.timeline.entries
        entry = entries[position]
        recent = [
            self.point(item.midi) for item in entries[max(0, position - RECENT + 1) : position]
        ]
        needle = self._needle(moment, position)
        self._links(canvas, moment, [*recent, needle])
        cx, cy = self.center
        canvas.drawLine(cx, cy, *needle, look.stroke(NOW, moment, 2.0, cap=skia.Paint.kButt_Cap))
        canvas.drawCircle(cx, cy, 2.6, look.fill(NOW, moment))
        canvas.drawCircle(*needle, 9, look.stroke(NOW, moment, 1.7))
        midi = entry.midi
        look.text(
            canvas, self._label_at(midi), 11, INK, NAMES[midi % 12], moment, anchor=5, bold=True
        )
        previous = entries[position - 1].midi if position else None
        frequency = 440 * 2 ** ((midi - 69) / 12)
        trend = _trend(
            [item.midi for item in entries[max(0, position - TREND_NOTES) : position + 1]]
        )
        values: tuple[tuple[str, Paints, bool], ...] = (
            (note_name(midi), SUNG, True),
            (f"{frequency:.1f} Hz", INK, False),
            (step_text(previous, midi), INK, False),
            (trend, SUNG, False),
            (self._pace(entry.start), INK, False),
        )
        for row, (text, paints, bold) in enumerate(values):
            x, y = self._readout(row)
            look.text(canvas, (x + 38, y), 12, paints, text, moment, bold=bold)

    def _links(self, canvas: skia.Canvas, moment: float, points: list[Point]) -> None:
        """최근 음을 잇는 선과 점. 오래된 것일수록 옅게 그린다."""
        if len(points) < 2:
            return
        count = len(points) - 1
        paths = [skia.Path() for _ in AGES]
        for index, (before, after) in enumerate(zip(points, points[1:], strict=False)):
            age = min(len(AGES) - 1, index * len(AGES) // count)
            paths[age].moveTo(*before)
            paths[age].lineTo(*after)
            paths[age].addCircle(*before, 0.5)
        for age, path in enumerate(paths):
            if not path.isEmpty():
                canvas.drawPath(path, self.look.stroke(faded(UPCOMING, AGES[age]), moment, 1.4))
        canvas.drawLine(*points[-2], *points[-1], self.look.stroke(SUNG, moment, 2.4))

    def _pace(self, moment: float) -> str:
        """지난 몇 초 동안 초당 음 수와 어림 빠르기."""
        first = bisect.bisect_right(self.starts, moment - PACE_SECONDS)
        last = bisect.bisect_right(self.starts, moment)
        rate = f"{(last - first) / PACE_SECONDS:.1f}/s"
        return f"{self.bpm} BPM · {rate}" if self.bpm is not None else rate
