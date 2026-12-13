"""네모난 칸: 멜로디 트레일. 지도처럼 칸 안을 좌→우, 아래로, 우→좌로 오가며 선을 그린다.

음표 하나가 한 걸음이다. 걸음 길이는 음 길이, 줄 안의 높낮이는 음높이(곡 음역 안에서)다. 칸
아래까지 차면 지난 그림을 지우고 위에서 다시 시작한다. 오래된 선일수록 옅어진다.
"""

from __future__ import annotations

import bisect
import random
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

import skia

from thebooth.visualizer.common import (
    LINGER_SECONDS,
    Box,
    Scene,
    Timeline,
    held,
    note_name,
    note_range,
    visible_spans,
)
from thebooth.visualizer.palette import INK, LABEL, NOW, UPCOMING, faded
from thebooth.visualizer.slot import Slot

if TYPE_CHECKING:
    from thebooth.melody import Note
    from thebooth.visualizer.draw import Look

MARGIN = 18.0
HEADER = 34.0
ROW_GAP = 30.0
BAND = 11.0  # 줄 가운데에서 음높이로 오르내리는 폭
STEP_PER_SECOND = 30.0
MIN_STEP = 6.0
LINE_WIDTH = 2.0
FADE_AFTER, FADE_SECONDS = 3.0, 20.0  # 이만큼 지나면 이 시간 동안 옅어진다
FRESH_ALPHA, FADED_ALPHA = 0x18, 0xC8
PAGE_FADE_SECONDS = 0.3
LEAD_SECONDS, TRAIL_SECONDS = 1.5, 2.0
STARS = 14

Segment = tuple[float, float, tuple[float, float, float, float]]


@dataclass
class Page:
    """한 번 칸을 다 채울 때까지의 그림. 선분은 (나타나는 시각, 그리는 데 걸리는 시간, 선)이다."""

    start: float
    end: float = 0.0
    segments: list[Segment] = field(default_factory=list)


Walk = tuple[float, float, float, float, float]


def pages(notes: list[Note], box: Box) -> tuple[list[Page], list[Walk]]:
    """페이지와, 음표마다 머리가 걷는 길(x1, y1, x2, y2, 걸리는 초)."""
    low, high = note_range(notes)
    left, right = box[0] + MARGIN, box[2] - MARGIN
    first_row = box[1] + HEADER + BAND
    last_row = box[3] - MARGIN - BAND
    result: list[Page] = []
    heads: list[Walk] = []
    page: Page | None = None
    x = y = base = 0.0
    direction = 1

    def height(midi: int) -> float:
        return base + BAND - (min(max(midi, low), high) - low) / max(high - low, 1) * 2 * BAND

    for note in notes:
        if page is None or base > last_row:
            if page is not None:
                page.end = note.start
            page = Page(note.start)
            result.append(page)
            x, base, direction = left, first_row, 1
            y = height(note.midi)
        target = height(note.midi)
        if target != y:
            page.segments.append((note.start, 0.0, (x, y, x, target)))
            y = target
        length = max(MIN_STEP, (note.end - note.start) * STEP_PER_SECOND)
        following = x + direction * length
        if not left <= following <= right:
            edge = right if direction > 0 else left
            duration = (note.end - note.start) * abs(edge - x) / length
            page.segments.append((note.start, duration, (x, y, edge, y)))
            base += ROW_GAP
            turn = note.start + duration
            page.segments.append((turn, 0.0, (edge, y, edge, height(note.midi))))
            rest = max(MIN_STEP, length - abs(edge - x))
            x, y, direction = edge, height(note.midi), -direction
            following = x + direction * min(rest, right - left)
            page.segments.append((turn, max(note.end - turn, 0.0), (x, y, following, y)))
        else:
            page.segments.append((note.start, note.end - note.start, (x, y, following, y)))
        _, walk, (hx1, hy1, hx2, hy2) = page.segments[-1]
        heads.append((hx1, hy1, hx2, hy2, walk))
        x = following
    if page is not None:
        page.end = notes[-1].end + TRAIL_SECONDS
    return result, heads


class Trail(Slot):
    def __init__(self, scene: Scene, box: Box, look: Look) -> None:
        super().__init__(scene, box, look, visible_spans(scene.notes, LEAD_SECONDS, TRAIL_SECONDS))
        self.pages, self.heads = pages(scene.notes, box)
        self.page_starts = [page.start for page in self.pages]
        self.timeline = Timeline(held(scene.notes, LINGER_SECONDS))
        scatter = random.Random(11)
        self.stars = [
            (
                box[0] + scatter.uniform(10, self.width - 10),
                box[1] + scatter.uniform(30, self.height - 10),
            )
            for _ in range(STARS)
        ]

    def paint(self, canvas: skia.Canvas, moment: float) -> None:
        look = self.look
        left, top, right, _ = self.box
        stars = look.fill(faded(LABEL, 0xA0), moment)
        for x, y in self.stars:
            canvas.drawCircle(x, y, 1.0, stars)
        look.text(canvas, (left + 12, top + 16), 11, faded(LABEL, 0x30), "MELODY TRAIL", moment)
        self._lines(canvas, moment)
        position = self.timeline.position(moment)
        if position is None:
            return
        entry = self.timeline.entries[position]
        x1, y1, x2, y2, walk = self.heads[entry.order]
        done = 1.0 if walk <= 0 else min(1.0, max(0.0, (moment - entry.start) / walk))
        x, y = x1 + (x2 - x1) * done, y1 + (y2 - y1) * done
        canvas.drawCircle(x, y, 5, look.stroke(NOW, moment, 1.6))
        canvas.drawCircle(x, y, 2.2, look.fill(NOW, moment))
        name = note_name(entry.midi)
        look.text(canvas, (x2, y2 + 16), 13, INK, name, moment, anchor=5, bold=True)
        counter = f"{name} · {entry.order + 1} NOTES"
        look.text(canvas, (right - 12, top + 16), 11, faded(LABEL, 0x30), counter, moment, anchor=6)

    def _lines(self, canvas: skia.Canvas, moment: float) -> None:
        index = bisect.bisect_right(self.page_starts, moment) - 1
        if index < 0 or moment >= self.pages[index].end:
            return
        page = self.pages[index]
        closing = min(1.0, (page.end - moment) / PAGE_FADE_SECONDS)
        for appear, duration, (x1, y1, x2, y2) in page.segments:
            if appear > moment:
                continue
            age = min(1.0, max(0.0, (moment - appear - FADE_AFTER) / FADE_SECONDS))
            alpha = round(FRESH_ALPHA + (FADED_ALPHA - FRESH_ALPHA) * age)
            if duration > 0 and moment < appear + duration:
                done = (moment - appear) / duration
                x2, y2 = x1 + (x2 - x1) * done, y1 + (y2 - y1) * done
            paint = self.look.stroke(
                faded(UPCOMING, alpha),
                moment,
                LINE_WIDTH,
                multiply=closing,
                cap=skia.Paint.kSquare_Cap,
            )
            canvas.drawLine(x1, y1, x2, y2, paint)
