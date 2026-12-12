"""720p 좌표로 ASS 그리기 이벤트를 쌓는다. 도형 좌표는 \\p4(1/8px)로 적는다."""

from __future__ import annotations

import math

from thebooth.tone import CHANGE_SECONDS, TEXT_CHANGE_SECONDS, Paints, Shade, color
from thebooth.video_options import Resolution, scale, timestamp
from thebooth.visualizer.palette import HALO

# (왼쪽, 위, 오른쪽, 아래)
Box = tuple[float, float, float, float]
Span = tuple[float, float]


def path(points: list[tuple[str, tuple[float, ...]]]) -> str:
    return " ".join(f"{op} " + " ".join(str(round(v * 8)) for v in values) for op, values in points)


def rounded(width: float, height: float, left: float = 0.0, top: float = 0.0) -> str:
    """양 끝이 둥근 막대. 폭과 높이가 같으면 원이다."""
    r = min(width, height) / 2
    k = r * 0.55228475
    x1, y1, x2, y2 = left, top, left + width, top + height
    return path(
        [
            ("m", (x1 + r, y1)),
            ("l", (x2 - r, y1)),
            ("b", (x2 - r + k, y1, x2, y1 + r - k, x2, y1 + r)),
            ("l", (x2, y2 - r)),
            ("b", (x2, y2 - r + k, x2 - r + k, y2, x2 - r, y2)),
            ("l", (x1 + r, y2)),
            ("b", (x1 + r - k, y2, x1, y2 - r + k, x1, y2 - r)),
            ("l", (x1, y1 + r)),
            ("b", (x1, y1 + r - k, x1 + r - k, y1, x1 + r, y1)),
        ]
    )


def rect(left: float, top: float, width: float, height: float) -> str:
    right, bottom = left + width, top + height
    return path([("m", (left, top)), ("l", (right, top, right, bottom, left, bottom))])


def stroke(x1: float, y1: float, x2: float, y2: float, width: float) -> str:
    """두 점을 잇는 두께 있는 선."""
    length = math.hypot(x2 - x1, y2 - y1) or 1.0
    dx, dy = -(y2 - y1) / length * width / 2, (x2 - x1) / length * width / 2
    return path(
        [
            ("m", (x1 + dx, y1 + dy)),
            ("l", (x2 + dx, y2 + dy, x2 - dx, y2 - dy, x1 - dx, y1 - dy)),
        ]
    )


def polyline(*points: tuple[float, float]) -> str:
    """테두리로 그릴 열린 경로."""
    return path([("m", points[0]), ("l", tuple(v for point in points[1:] for v in point))])


def dot(x: float, y: float) -> str:
    """테두리를 두르면 둥근 점이 되는 1px 사각형."""
    return path([("m", (x, y)), ("l", (x + 1, y, x + 1, y + 1, x, y + 1))])


def _loop(
    radius: float, x: float, y: float, sides: int, reverse: bool
) -> list[tuple[float, float]]:
    turns = [2 * math.pi * i / sides for i in range(sides)]
    if reverse:
        turns.reverse()
    return [(x + radius * math.cos(a), y + radius * math.sin(a)) for a in turns]


def circle(radius: float, x: float = 0.0, y: float = 0.0, sides: int = 40) -> str:
    points = _loop(radius, x, y, sides, False)
    return path([("m", points[0]), ("l", tuple(v for point in points[1:] for v in point))])


def ring(radius: float, width: float, x: float = 0.0, y: float = 0.0, sides: int = 48) -> str:
    """두께 있는 원. 안쪽 고리를 반대로 돌려 가운데를 비운다."""
    outer = _loop(radius + width / 2, x, y, sides, False)
    inner = _loop(max(radius - width / 2, 0.1), x, y, sides, True)
    return path(
        [
            ("m", outer[0]),
            ("l", tuple(v for point in outer[1:] for v in point)),
            ("m", inner[0]),
            ("l", tuple(v for point in inner[1:] for v in point)),
        ]
    )


class Canvas:
    """720p 좌표를 출력 해상도로 옮겨 이벤트를 쌓는다."""

    def __init__(self, resolution: Resolution, shade: Shade) -> None:
        self.factor = scale(resolution)
        self.shade = shade
        self.lines: list[str] = []

    def add(self, style: str, start: float, end: float, tags: str, body: str) -> None:
        if timestamp(start) != timestamp(end):
            self.lines.append(
                f"Dialogue: 0,{timestamp(start)},{timestamp(end)},{style},,0,0,0,,{{{tags}}}{body}"
            )

    def paint(
        self,
        span: Span,
        fill: Paints,
        outline: Paints | None = None,
        seconds: float = CHANGE_SECONDS,
    ) -> str:
        return self.shade.tags(
            *span,
            lambda tone: color(fill[tone]) + (color(outline[tone], 3) if outline else ""),
            seconds,
        )

    def point(self, x: float, y: float) -> str:
        return f"{x * self.factor:.2f},{y * self.factor:.2f}"

    def shape(
        self,
        style: str,
        span: Span,
        origin: tuple[float, float],
        fill: Paints,
        drawing: str,
        tags: str = "",
        outline: Paints | None = None,
    ) -> None:
        """도형 좌표 (0, 0)을 `origin`에 둔다."""
        self.add(
            style,
            *span,
            f"\\an7\\pos({self.point(*origin)}){self.zoom()}"
            f"{self.paint(span, fill, outline)}{tags}\\p4",
            drawing,
        )

    def strokes(
        self,
        style: str,
        span: Span,
        origin: tuple[float, float],
        paint: Paints,
        drawing: str,
        width: float,
        tags: str = "",
    ) -> None:
        """폭 없는 경로(`polyline`)를 테두리 굵기 `width`로 그린다. 채우기는 투명하다."""
        body = self.shade.tags(*span, lambda tone: f"\\1a&HFF&{color(paint[tone], 3)}")
        self.add(
            style,
            *span,
            f"\\an7\\pos({self.point(*origin)}){self.zoom()}\\bord{width * self.factor:g}"
            f"{body}{tags}\\p4",
            drawing,
        )

    def text(
        self,
        span: Span,
        origin: tuple[float, float],
        size: float,
        fill: Paints,
        body: str,
        tags: str = "",
        anchor: int = 4,
    ) -> None:
        self.add(
            "VIZTEXT",
            *span,
            f"\\an{anchor}\\pos({self.point(*origin)})\\fs{size * self.factor:g}"
            f"\\bord{1.6 * self.factor:g}"
            f"{self.paint(span, fill, HALO, TEXT_CHANGE_SECONDS)}{tags}",
            body,
        )

    def clip(self, box: Box) -> str:
        return "\\clip(" + ",".join(str(round(edge * self.factor)) for edge in box) + ")"

    def flow(
        self,
        style: str,
        span: Span,
        start: float,
        line: tuple[float, float],
        y: float,
        window: Box,
        fill: Paints,
        drawing: str,
        tags: str = "",
    ) -> None:
        """도형 좌표 x=0이 `start`에 재생선에 닿도록 일정한 속도로 왼쪽으로 흐른다.

        `line`은 (재생선 x, 초당 px)이다.
        """
        line_x, speed = line
        # 이벤트 시각은 1/100초로 잘리므로 자른 시각에서 위치를 다시 구한다.
        first, last = math.floor(span[0] * 100) / 100, math.ceil(span[1] * 100) / 100
        x1, x2 = ((line_x + (start - moment) * speed) * self.factor for moment in (first, last))
        level = y * self.factor
        self.add(
            style,
            first,
            last,
            f"\\an7\\move({x1:.2f},{level:.2f},{x2:.2f},{level:.2f}){self.clip(window)}"
            f"{self.zoom()}{self.paint((first, last), fill)}{tags}\\p4",
            drawing,
        )

    def zoom(self) -> str:
        return "" if self.factor == 1 else f"\\fscx{self.factor * 100:g}\\fscy{self.factor * 100:g}"

    def scaled(self, percent: float) -> str:
        """출력 해상도 배율을 곱한 \\fscx·\\fscy."""
        value = percent * self.factor
        return f"\\fscx{value:g}\\fscy{value:g}"
