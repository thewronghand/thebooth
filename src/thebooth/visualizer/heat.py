"""길쭉한 칸: 위는 보컬 음량 파형, 아래는 음높이 줄에 칸을 흩뿌린 히트맵.

둘 다 일정한 속도로 왼쪽으로 흐른다. 히트맵은 음높이를 열 줄로 나눠 부르는 음의 줄에 작은 칸을
놓고, 칸의 진하기는 그때 음량이다. 재생선만 진하게, 나머지는 옅게 둔다.
"""

from __future__ import annotations

import bisect
import math
from typing import TYPE_CHECKING

import skia

from thebooth.visualizer.common import Box, Scene, level_at, note_range, visible_spans
from thebooth.visualizer.draw import pill
from thebooth.visualizer.palette import GRID, MINT, SUNG, TEAL, UPCOMING, faded
from thebooth.visualizer.slot import Slot

if TYPE_CHECKING:
    from thebooth.tone import Paints
    from thebooth.visualizer.draw import Look

PADDING = 18.0
LINE_RATIO = 0.42  # 재생선 위치(칸 폭 대비)
WINDOW_SECONDS = 11.0  # 칸 폭에 보이는 시간
BASELINE = 40.0  # 칸 위에서 파형 바닥선까지
WAVE_HEIGHT = 22.0
WAVE_STEP, WAVE_WIDTH = 6.0, 2.8
HEAT_TOP = 50.0
ROWS, ROW_HEIGHT, ROW_GAP = 10, 3.6, 1.6
CELL_STEP, CELL_WIDTH = 9.0, 7.0
SHADES = 4  # 칸 진하기 단계
LOUD = 0.75  # 이보다 크면 옆 줄에도 칸을 흩뿌린다


def _cell_paints(base: Paints, opacity: float) -> Paints:
    return faded(base, round(255 * (1 - opacity)))


# 단계별 (지난 칸, 다가올 칸) 색
CELLS = tuple(
    (
        _cell_paints(SUNG, 0.2 + 0.55 * (i + 0.5) / SHADES),
        _cell_paints(UPCOMING, 0.08 + 0.22 * (i + 0.5) / SHADES),
    )
    for i in range(SHADES)
)


class Heat(Slot):
    def __init__(self, scene: Scene, box: Box, look: Look) -> None:
        left, top, right, _ = box
        self.start_x, self.end_x = left + PADDING, right - PADDING
        self.line = self.start_x + (self.end_x - self.start_x) * LINE_RATIO
        self.speed = (self.end_x - self.start_x) / WINDOW_SECONDS
        self.lead = (self.end_x - self.line) / self.speed
        self.trail = (self.line - self.start_x) / self.speed
        super().__init__(scene, box, look, visible_spans(scene.notes, self.lead, self.trail))
        self.low, self.high = note_range(scene.notes)
        self.starts = [note.start for note in scene.notes]
        self.longest = max((note.end - note.start for note in scene.notes), default=0.0)

    def paint(self, canvas: skia.Canvas, moment: float) -> None:
        look = self.look
        top, bottom = self.box[1], self.box[3]
        span = self.end_x - self.start_x
        baseline = skia.Rect.MakeXYWH(self.start_x, top + BASELINE, span, 1.1)
        canvas.drawRect(baseline, look.fill(faded(GRID, 0xE0), moment))
        dots = look.fill(faded(SUNG, 0x50), moment)
        for i in range(3):
            canvas.drawRRect(pill(self.start_x + i * 11, top + 9, 6, 6), dots)
        dashes = look.fill(faded(GRID, 0xD0), moment)
        for i, width in enumerate((46, 38, 42)):
            canvas.drawRect(
                skia.Rect.MakeXYWH(self.end_x - 150 + i * 52, top + 11, width, 2.6), dashes
            )
        ahead = skia.Rect.MakeLTRB(self.line, top, self.end_x, bottom)
        behind = skia.Rect.MakeLTRB(self.start_x, top, self.line, bottom)
        for clip, upcoming in ((ahead, True), (behind, False)):
            canvas.save()
            canvas.clipRect(clip, doAntiAlias=True)
            self._wave(canvas, moment, upcoming)
            self._cells(canvas, moment, upcoming)
            canvas.restore()
        playhead = skia.Rect.MakeXYWH(self.line - 1.1, top + 8, 2.2, bottom - top - 16)
        canvas.drawRect(playhead, look.fill(SUNG, moment))

    def _x(self, at: float, moment: float) -> float:
        return self.line + (at - moment) * self.speed

    def _wave(self, canvas: skia.Canvas, moment: float, upcoming: bool) -> None:
        """음량 막대. 막대는 시간 격자(0초 기준 `WAVE_STEP`px 간격)에 고정돼 함께 흐른다."""
        paint = self.look.fill(faded(TEAL, 0xB8) if upcoming else faded(MINT, 0x40), moment)
        step = WAVE_STEP / self.speed
        begin, finish = (moment, moment + self.lead) if upcoming else (moment - self.trail, moment)
        floor = self.box[1] + BASELINE
        path = skia.Path()
        for index in range(max(0, math.floor((begin - step) / step)), math.ceil(finish / step) + 1):
            at = index * step
            height = max(1.0, level_at(self.scene, at) * WAVE_HEIGHT)
            path.addRect(
                skia.Rect.MakeXYWH(self._x(at, moment), floor - height, WAVE_WIDTH, height)
            )
        canvas.drawPath(path, paint)

    def _cells(self, canvas: skia.Canvas, moment: float, upcoming: bool) -> None:
        """음표 시작부터 `CELL_STEP`px마다 그 줄에 칸을 놓는다. 진하기는 그때 음량이다."""
        begin, finish = (moment, moment + self.lead) if upcoming else (moment - self.trail, moment)
        groups = [skia.Path() for _ in range(SHADES)]
        step = CELL_STEP / self.speed
        top = self.box[1] + HEAT_TOP
        first = bisect.bisect_left(self.starts, begin - self.longest)
        last = bisect.bisect_right(self.starts, finish)
        for note in self.notes[first:last]:
            if note.end <= begin:
                continue
            clamped = min(max(note.midi, self.low), self.high)
            row = round((self.high - clamped) / max(self.high - self.low, 1) * (ROWS - 1))
            count = math.ceil((note.end - note.start) / step)
            for index in range(count):
                at = note.start + index * step
                if at + step < begin or at > finish:
                    continue
                heat = level_at(self.scene, at)
                shade = min(SHADES - 1, int(heat * SHADES))
                x = self._x(at, moment)
                width = min(CELL_WIDTH, (note.end - at) * self.speed)
                y = top + row * (ROW_HEIGHT + ROW_GAP)
                groups[shade].addRect(skia.Rect.MakeXYWH(x, y, width, ROW_HEIGHT))
                if heat > LOUD:
                    neighbour = row - 1 if row > ROWS // 2 else row + 1
                    y = top + neighbour * (ROW_HEIGHT + ROW_GAP)
                    groups[0].addRect(skia.Rect.MakeXYWH(x + 2, y, min(4.0, width), ROW_HEIGHT))
        for shade, path in enumerate(groups):
            if not path.isEmpty():
                past, coming = CELLS[shade]
                canvas.drawPath(path, self.look.fill(coming if upcoming else past, moment))
