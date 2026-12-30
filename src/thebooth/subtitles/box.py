"""자막 뒤 박스의 자리와 그림."""

from __future__ import annotations

from dataclasses import dataclass

from thebooth.subtitles.typefaces import Faces, Metrics
from thebooth.subtitles.widths import ANCHOR_SHARE, box_width_factor
from thebooth.video_options import Resolution, coordinate, dimensions

Bounds = tuple[int, int, int, int]
# 박스와 같은 스타일이라 박스를 끄면 함께 빠지고, 이 이름으로 박스와 구별해 진하기는 따로 둔다.
OUTLINE_NAME = "outline"


@dataclass(frozen=True)
class BoxRow:
    """박스에 담을 한 줄. 길이는 720p 기준이고 `offset`은 박스 기준 y에서 내려온 만큼이다."""

    style: str
    text: str
    size: float
    spacing: float
    offset: float
    overhang: float  # 외곽선·그림자
    own: Metrics | None = None
    dx: float = 0.0
    scale_x: float = 1.0
    scale_y: float = 1.0

    def width(self, faces: Faces | None) -> float:
        return max(
            (
                box_width_factor(part, self.style, faces, self.own) * self.size
                + max(len(part) - 1, 0) * self.spacing
            )
            * self.scale_x
            for part in self.text.split("\n")
        ) + self.overhang * max(self.scale_x, self.scale_y)

    def bottom(self) -> float:
        height = self.size * 1.3 * len(self.text.split("\n")) + 6
        return self.offset + height * self.scale_y


def box_bounds(
    anchor: int,
    x: float,
    y: float,
    rows: list[BoxRow],
    resolution: Resolution,
    faces: Faces | None = None,
) -> Bounds:
    # 720p 기준 좌우 24px, 상단 18px, 하단 22px 및 외곽선·그림자 여유.
    widths = [row.width(faces) for row in rows]
    share = ANCHOR_SHARE[anchor]
    left = min(x + row.dx - width * share - 24 for row, width in zip(rows, widths, strict=True))
    right = max(
        x + row.dx + width * (1 - share) + 24 for row, width in zip(rows, widths, strict=True)
    )
    bottom = max(row.bottom() for row in rows)
    screen_w, screen_h = dimensions(resolution)
    x1 = min(screen_w, max(0, coordinate(max(left, 0), resolution)))
    x2 = min(screen_w, max(x1, coordinate(max(right, 0), resolution)))
    y1 = min(screen_h, max(0, coordinate(max(y - 18, 0), resolution)))
    y2 = min(screen_h, max(y1, coordinate(max(y + bottom + 22, 0), resolution)))
    return x1, y1, x2, y2


def _curve(size: int) -> int:
    """반지름이 `size`인 모서리를 베지에 곡선으로 그릴 때의 손잡이 길이."""
    return int(size * 0.55228475 + 0.5)


def _radius(bounds: Bounds, resolution: Resolution) -> int:
    x1, y1, x2, y2 = bounds
    return min(coordinate(12, resolution), (x2 - x1) // 2, (y2 - y1) // 2)


def _rounded(w: int, h: int, r: int) -> str:
    t = _curve(r)
    return (
        f"m {r} 0 l {w - r} 0 b {w - r + t} 0 {w} {r - t} {w} {r} "
        f"l {w} {h - r} b {w} {h - r + t} {w - r + t} {h} {w - r} {h} "
        f"l {r} {h} b {r - t} {h} 0 {h - r + t} 0 {h - r} "
        f"l 0 {r} b 0 {r - t} {r - t} 0 {r} 0"
    )


def draw_box(times: str, bounds: Bounds, resolution: Resolution, fill: str = "") -> str:
    x1, y1, x2, y2 = bounds
    w, h = x2 - x1, y2 - y1
    r = _radius(bounds, resolution)
    drawing = _rounded(w, h, r)
    return f"Dialogue: 0,{times},BOX,,0,0,0,,{{\\an7\\pos({x1},{y1}){fill}\\p1}}{drawing}{{\\p0}}"


def draw_box_outline(
    times: str, bounds: Bounds, resolution: Resolution, line: int, color: str
) -> str:
    """박스 가장자리 안쪽에 겹쳐 그리는 테두리. `line`은 반 픽셀 단위다."""
    x1, y1, x2, y2 = bounds
    w, h = (x2 - x1) * 2, (y2 - y1) * 2
    r = _radius(bounds, resolution) * 2
    # 안쪽은 반대로 돌아 libass가 비워 둔다.
    a, right, bottom = line, w - line, h - line
    s = max(r - line, 0)
    u = _curve(s)
    inner = (
        f"m {a + s} {a} b {a + s - u} {a} {a} {a + s - u} {a} {a + s} "
        f"l {a} {bottom - s} b {a} {bottom - s + u} {a + s - u} {bottom} {a + s} {bottom} "
        f"l {right - s} {bottom} b {right - s + u} {bottom} {right} {bottom - s + u} "
        f"{right} {bottom - s} "
        f"l {right} {a + s} b {right} {a + s - u} {right - s + u} {a} {right - s} {a} "
        f"l {a + s} {a}"
    )
    return (
        f"Dialogue: 0,{times},BOX,{OUTLINE_NAME},0,0,0,,"
        f"{{\\an7\\pos({x1},{y1}){color}\\p2}}{_rounded(w, h, r)} {inner}{{\\p0}}"
    )
