"""길쭉한 칸: 리듬게임처럼 원근 레인을 따라 음표가 판정선으로 떨어진다.

레인은 음이름 열두 개(C~B)다. 음표는 부르기 `AHEAD_SECONDS` 전에 소실점 쪽에서 나타나 음표가
시작하는 순간 판정선에 닿고, 부르는 동안 그 레인의 판정 원이 켜진다. 떨어지는 속도는 원근에
맞춰 판정선에 가까울수록 빨라진다.
"""

from __future__ import annotations

import bisect
from typing import TYPE_CHECKING

import skia

from thebooth.visualizer.common import (
    NAMES,
    Box,
    Scene,
    Timeline,
    held,
    spans,
    tempo,
)
from thebooth.visualizer.palette import EDGE, GRID, INK, LABEL, NOW, SUNG, UPCOMING, faded
from thebooth.visualizer.slot import Slot

if TYPE_CHECKING:
    from thebooth.melody import Note
    from thebooth.visualizer.draw import Look

LANES = 12
AHEAD_SECONDS = 2.4
TRAIL_SECONDS = 0.5
INSET = 120.0  # 판정선 양 끝이 칸 가장자리에서 떨어진 거리
VANISH_TOP = 6.0
JUDGE_BOTTOM = 24.0
EASE = 1.6
HEAD_WIDTH, HEAD_HEIGHT = 20.0, 5.0
TAIL_WIDTH = 5.0
MIN_HOLD_SECONDS = 0.08
FAR_SCALE = 0.3  # 소실점에서의 크기
TAIL = faded(UPCOMING, 0x90)


class Rhythm(Slot):
    def __init__(self, scene: Scene, box: Box, look: Look) -> None:
        notes = scene.notes
        visible = spans([(max(0.0, n.start - AHEAD_SECONDS), n.end + TRAIL_SECONDS) for n in notes])
        super().__init__(scene, box, look, visible)
        left, top, right, bottom = box
        self.vx, self.vy = (left + right) / 2, top + VANISH_TOP
        self.judge = bottom - JUDGE_BOTTOM
        self.lane_left, self.lane_right = left + INSET, right - INSET
        self.bpm = tempo(notes)
        self.timeline = Timeline(held(notes))
        self.starts = [note.start for note in notes]
        self.longest = max((note.end - note.start for note in notes), default=0.0)

    def lane_x(self, lane: int, depth: float) -> float:
        """판정선에서 depth=1, 소실점에서 depth=0인 높이의 레인 가운데."""
        x = self.lane_left + (lane + 0.5) * (self.lane_right - self.lane_left) / LANES
        return self.vx + (x - self.vx) * depth

    def height_at(self, depth: float) -> float:
        return self.vy + (self.judge - self.vy) * depth

    def paint(self, canvas: skia.Canvas, moment: float) -> None:
        self._frame(canvas, moment)
        self._falling(canvas, moment)
        self._now(canvas, moment)

    def _frame(self, canvas: skia.Canvas, moment: float) -> None:
        look = self.look
        left, _, right, bottom = self.box
        span = self.lane_right - self.lane_left
        edges = skia.Path()
        for i in range(LANES + 1):
            edges.moveTo(self.vx, self.vy)
            edges.lineTo(self.lane_left + i * span / LANES, self.judge + 6)
        canvas.drawPath(
            edges, look.stroke(faded(GRID, 0xD8), moment, 1.1, cap=skia.Paint.kButt_Cap)
        )
        depths = skia.Path()
        for k in (0.25, 0.5, 0.75):
            y = self.height_at(k)
            depths.moveTo(self.vx + (self.lane_left - self.vx) * k, y)
            depths.lineTo(self.vx + (self.lane_right - self.vx) * k, y)
        canvas.drawPath(
            depths, look.stroke(faded(GRID, 0xE4), moment, 1.0, cap=skia.Paint.kButt_Cap)
        )
        judge = skia.Rect.MakeXYWH(self.lane_left - 20, self.judge - 0.5, span + 40, 1.4)
        canvas.drawRect(judge, look.fill(faded(EDGE, 0x80), moment))
        ring = look.stroke(faded(GRID, 0x99), moment, 1.3)
        for i, name in enumerate(NAMES):
            x = self.lane_x(i, 1)
            canvas.drawCircle(x, self.judge, 7, ring)
            look.text(canvas, (x, self.judge + 15), 10, faded(LABEL, 0x58), name, moment, anchor=5)
        look.text(canvas, (left + 12, bottom - 12), 12, LABEL, "LEAD", moment)
        if self.bpm is not None:
            label = f"{self.bpm} BPM"
            look.text(canvas, (right - 12, bottom - 12), 12, LABEL, label, moment, anchor=6)

    def _visible_notes(self, moment: float) -> list[Note]:
        first = bisect.bisect_left(self.starts, moment - self.longest - MIN_HOLD_SECONDS)
        last = bisect.bisect_right(self.starts, moment + AHEAD_SECONDS)
        return self.notes[first:last]

    def _falling(self, canvas: skia.Canvas, moment: float) -> None:
        look = self.look
        tail, head, ink = look.fill(TAIL, moment), look.fill(SUNG, moment), look.fill(INK, moment)
        reach = (self.judge - self.vy) * 0.7
        for note in self._visible_notes(moment):
            lane = note.midi % 12
            duration = note.end - note.start
            length = min(duration, AHEAD_SECONDS) / AHEAD_SECONDS * reach
            tall = max(length, TAIL_WIDTH)
            if moment < note.start:
                progress = 1 - (note.start - moment) / AHEAD_SECONDS
                if progress <= 0:
                    continue
                depth = progress**EASE
                size = FAR_SCALE + (1 - FAR_SCALE) * depth
                x, y = self.lane_x(lane, depth), self.height_at(depth)
                self._piece(canvas, (x, y), size, size * tall, tail, head)
            elif moment < note.start + max(duration, MIN_HOLD_SECONDS):
                left = 1 - (moment - note.start) / max(duration, MIN_HOLD_SECONDS)
                x = self.lane_x(lane, 1)
                self._piece(canvas, (x, self.judge), 1.0, tall * left, tail, ink)

    @staticmethod
    def _piece(
        canvas: skia.Canvas,
        at: tuple[float, float],
        size: float,
        tall: float,
        tail: skia.Paint,
        head: skia.Paint,
    ) -> None:
        """판정선 쪽 끝이 `at`인 꼬리와 머리."""
        x, y = at
        if tall > 0:
            width = TAIL_WIDTH * size
            canvas.drawRect(skia.Rect.MakeXYWH(x - width / 2, y - tall, width, tall), tail)
        width, height = HEAD_WIDTH * size, HEAD_HEIGHT * size
        canvas.drawRect(skia.Rect.MakeXYWH(x - width / 2, y - height / 2, width, height), head)

    def _now(self, canvas: skia.Canvas, moment: float) -> None:
        position = self.timeline.position(moment)
        if position is None:
            return
        x = self.lane_x(self.timeline.entries[position].midi % 12, 1)
        canvas.drawCircle(x, self.judge, 7, self.look.fill(faded(SUNG, 0xA0), moment))
        canvas.drawCircle(x, self.judge, 7, self.look.stroke(NOW, moment, 1.8))
