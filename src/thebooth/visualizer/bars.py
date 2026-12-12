"""길쭉한 칸: 피아노 롤처럼 흐르는 음정 막대.

막대는 일정한 속도로 왼쪽으로 흐르고, 음표가 시작하는 순간 왼쪽 끝이 재생선에 닿는다. 재생선
오른쪽은 부를 음, 왼쪽은 부른 음이라 같은 막대를 재생선에서 잘라 두 색으로 그린다.
부르는 동안에는 그 막대가 빛나고, 그 음의 가로줄과 왼쪽 음이름이 밝아진다.
"""

from __future__ import annotations

import bisect
import math
from typing import TYPE_CHECKING

import skia

from thebooth.visualizer.common import (
    Box,
    Scene,
    Timeline,
    held,
    note_name,
    note_range,
    visible_spans,
)
from thebooth.visualizer.draw import pill
from thebooth.visualizer.palette import (
    BAND,
    GLOW,
    GRID,
    HIGHLIGHT,
    HIGHLIGHT_LINE,
    INK,
    LABEL,
    NOW,
    OCTAVE,
    SUNG,
    UPCOMING,
    faded,
)
from thebooth.visualizer.slot import Slot

if TYPE_CHECKING:
    from thebooth.melody import Note
    from thebooth.visualizer.draw import Look

AXIS = 40.0  # 칸 왼쪽에서 음이름 축까지
LINE = 170.0  # 음이름 축에서 재생선까지
PADDING = 10.0
SPEED = 120.0  # 초당 px
BAR_GAP = 1.0
MIN_BAR_WIDTH = 4.0
MIN_HIT_SECONDS = 0.08
GLOW_SIGMA = 2.0
BLACK_KEYS = (1, 3, 6, 8, 10)
SUNG_BAR = faded(SUNG, 0x30)


class Bars(Slot):
    def __init__(self, scene: Scene, box: Box, look: Look) -> None:
        left, top, right, bottom = box
        self.axis, self.roll_right = left + AXIS, right - PADDING
        self.line = self.axis + LINE
        self.lead = (self.roll_right - self.line) / SPEED
        self.trail = (self.line - self.axis) / SPEED
        super().__init__(scene, box, look, visible_spans(scene.notes, self.lead, self.trail))
        low, high = note_range(scene.notes)
        self.lowest, self.highest = math.floor(low) - 1, math.ceil(high) + 1
        self.row = (bottom - top - 2 * PADDING) / (self.highest - self.lowest + 1)
        self.timeline = Timeline(held(scene.notes))
        self.starts = [note.start for note in scene.notes]
        self.longest = max((note.end - note.start for note in scene.notes), default=0.0)
        self.glow = skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, GLOW_SIGMA)

    def level(self, midi: float) -> float:
        clamped = min(max(midi, self.lowest), self.highest)
        return self.box[3] - PADDING - (clamped - self.lowest + 0.5) * self.row

    def paint(self, canvas: skia.Canvas, moment: float) -> None:
        self._grid(canvas, moment)
        self._flowing(canvas, moment)
        self._now(canvas, moment)

    def _grid(self, canvas: skia.Canvas, moment: float) -> None:
        look, row = self.look, self.row
        width = self.roll_right - self.axis
        keys = range(self.lowest, self.highest + 1)
        band = look.fill(BAND, moment)
        for midi in keys:
            if midi % 12 in BLACK_KEYS:
                y = self.level(midi) - row / 2
                canvas.drawRect(skia.Rect.MakeXYWH(self.axis, y, width, row), band)
        grid = look.fill(GRID, moment)
        octave = look.fill(OCTAVE, moment)
        for midi in keys:
            y = self.level(midi) + row / 2
            if midi % 12:
                canvas.drawRect(skia.Rect.MakeXYWH(self.axis, y, width, 1.0), grid)
            else:
                canvas.drawRect(skia.Rect.MakeXYWH(self.axis, y, width, 1.3), octave)
                label = note_name(midi)
                look.text(canvas, (self.box[0] + 8, self.level(midi)), 12, LABEL, label, moment)

    def _visible_notes(self, moment: float) -> list[Note]:
        """지금 칸 안에 걸치는 음표."""
        first = bisect.bisect_left(self.starts, moment - self.trail - self.longest)
        last = bisect.bisect_right(self.starts, moment + self.lead)
        return self.notes[first:last]

    def _flowing(self, canvas: skia.Canvas, moment: float) -> None:
        look, line = self.look, self.line
        top, bottom = self.box[1], self.box[3]
        ahead = skia.Rect.MakeLTRB(line, top, self.roll_right, bottom)
        behind = skia.Rect.MakeLTRB(self.axis, top, line, bottom)
        whole = skia.Rect.MakeLTRB(self.axis, top, self.roll_right, bottom)
        upcoming, sung = look.fill(UPCOMING, moment), look.fill(SUNG_BAR, moment)
        now = look.fill(NOW, moment)
        glow = look.fill(GLOW, moment)
        glow.setMaskFilter(self.glow)
        height = self.row * 0.84
        for note in self._visible_notes(moment):
            width = max((note.end - note.start) * SPEED - BAR_GAP, MIN_BAR_WIDTH)
            x = line + (note.start - moment) * SPEED
            y = self.level(note.midi) - height / 2
            shape = pill(x, y, width, height)
            hit = note.start <= moment < max(note.end, note.start + MIN_HIT_SECONDS)
            for clip, paint in ((ahead, upcoming), (behind, sung)):
                canvas.save()
                canvas.clipRect(clip, doAntiAlias=True)
                canvas.drawRRect(shape, paint)
                canvas.restore()
            if hit:
                canvas.save()
                canvas.clipRect(whole, doAntiAlias=True)
                canvas.drawRRect(pill(x - 2, y - 2, width + 4, height + 4), glow)
                canvas.drawRRect(shape, now)
                canvas.restore()

    def _now(self, canvas: skia.Canvas, moment: float) -> None:
        look, row = self.look, self.row
        top, bottom = self.box[1], self.box[3]
        playhead = look.fill(faded(NOW, 0x30), moment)
        canvas.drawRect(
            skia.Rect.MakeXYWH(self.line - 0.9, top + 6, 1.8, bottom - top - 12), playhead
        )
        position = self.timeline.position(moment)
        if position is None:
            return
        midi = self.timeline.entries[position].midi
        y = self.level(midi)
        width = self.roll_right - self.axis
        canvas.drawRect(
            skia.Rect.MakeXYWH(self.axis, y - row / 2, width, row), look.fill(HIGHLIGHT, moment)
        )
        canvas.drawRect(
            skia.Rect.MakeXYWH(self.axis, y - 0.5, width, 1.3), look.fill(HIGHLIGHT_LINE, moment)
        )
        name = note_name(midi)
        look.text(canvas, (self.box[0] + 8, y), 12, NOW, name, moment, bold=True)
        look.text(canvas, (self.line + 6, y - row - 7), 14, INK, name, moment, bold=True)
