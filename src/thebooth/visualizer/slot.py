"""칸 하나를 그리는 공통 틀: 보이는 구간, 들고 날 때의 페이드, 바탕, 칸 밖 자르기."""

from __future__ import annotations

import skia

from thebooth.visualizer.common import Box, Scene, Span, span_fade
from thebooth.visualizer.draw import Look


class Slot:
    """`SlotPainter`의 바탕. 하위 클래스는 `paint`에서 칸 안을 그린다."""

    def __init__(self, scene: Scene, box: Box, look: Look, visible: list[Span]) -> None:
        self.scene = scene
        self.notes = scene.notes
        self.box = box
        self.look = look
        self.spans = visible

    @property
    def width(self) -> float:
        return self.box[2] - self.box[0]

    @property
    def height(self) -> float:
        return self.box[3] - self.box[1]

    def advance(self, moment: float) -> None:
        return None

    def draw(self, canvas: skia.Canvas, moment: float) -> None:
        fade = span_fade(self.spans, moment)
        if fade <= 0:
            return
        rect = skia.Rect.MakeLTRB(*self.box)
        if fade < 1:
            canvas.saveLayerAlpha(rect, round(fade * 255))
        else:
            canvas.save()
        canvas.clipRect(rect)
        self.look.panel(canvas, self.box, moment)
        self.paint(canvas, moment)
        canvas.restore()

    def paint(self, canvas: skia.Canvas, moment: float) -> None:
        raise NotImplementedError
