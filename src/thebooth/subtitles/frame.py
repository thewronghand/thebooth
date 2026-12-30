"""칸의 테두리와 그림 위의 추적선. 테두리는 비주얼라이저 칸의 테두리와 굵기·색이 같다."""

from __future__ import annotations

import math

from thebooth.screen_layout import SMALL_AREAS, Box, OutlineArea, Split
from thebooth.subtitle_look import SubtitleLook
from thebooth.subtitles.colors import frame_color, tracking_color
from thebooth.video_options import coordinate, scale, timestamp
from thebooth.visualizer.payload import media_boxes

type _Point = tuple[float, float]

# 추적선의 자리는 그림 칸의 폭과 높이에 대한 비율이다.
_TARGETS: tuple[Box, ...] = ((0.30, 0.18, 0.62, 0.59), (0.70, 0.60, 0.89, 0.86))
_LINKS: tuple[_Point, ...] = ((0.46, 0.38), (0.79, 0.73), (0.12, 0.85))
_CORNER = 24.0  # 모서리 표시의 길이
_TRACKING_WIDTH = 2.5


def _polygon(points: list[_Point]) -> str:
    (x, y), *rest = ((round(x), round(y)) for x, y in points)
    return f"m {x} {y} l " + " ".join(f"{x} {y}" for x, y in rest)


def _outline(box: Box, line: float) -> list[str]:
    """`box` 안쪽에 붙여 그리는 테두리."""
    left, top, right, bottom = box
    sides = (
        (left, top, right, top + line),
        (left, bottom - line, right, bottom),
        (left, top + line, left + line, bottom - line),
        (right - line, top + line, right, bottom - line),
    )
    return [_polygon([(x1, y1), (x2, y1), (x2, y2), (x1, y2)]) for x1, y1, x2, y2 in sides]


def _segment(start: _Point, end: _Point, line: float) -> str:
    """두 점을 잇는 굵기 `line`의 선. 꺾이는 곳이 비지 않게 양 끝을 반 굵기만큼 늘린다."""
    length = math.dist(start, end)
    x, y = ((b - a) / length * line / 2 for a, b in zip(start, end, strict=True))
    (x1, y1), (x2, y2) = (start[0] - x, start[1] - y), (end[0] + x, end[1] + y)
    return _polygon([(x1 + y, y1 - x), (x2 + y, y2 - x), (x2 - y, y2 + x), (x1 - y, y1 + x)])


def _corners(target: Box, arm: float, line: float) -> list[str]:
    left, top, right, bottom = target
    shapes: list[str] = []
    for x, across in ((left, arm), (right, -arm)):
        for y, down in ((top, arm), (bottom, -arm)):
            shapes.append(_segment((x, y), (x + across, y), line))
            shapes.append(_segment((x, y), (x, y + down), line))
    return shapes


def _shape_event(
    look: SubtitleLook, seconds: float, box: Box, color: str, shapes: list[str]
) -> str:
    left, top = (coordinate(value, look.resolution) for value in box[:2])
    return (
        f"Dialogue: 0,{timestamp(0)},{timestamp(seconds + 1)},FOOT,,0,0,0,,"
        f"{{\\an7\\pos({left},{top}){color}\\p2}}{' '.join(shapes)}{{\\p0}}"
    )


def _tracking(look: SubtitleLook, seconds: float, picture: Box) -> str:
    unit = scale(look.resolution) * 2
    width, height = (picture[2] - picture[0]) * unit, (picture[3] - picture[1]) * unit
    line, arm = _TRACKING_WIDTH * unit, _CORNER * unit
    shapes: list[str] = []
    for left, top, right, bottom in _TARGETS:
        target = (left * width, top * height, right * width, bottom * height)
        shapes += _corners(target, arm, line)
    points = [(x * width, y * height) for x, y in _LINKS]
    for start, end in zip(points, points[1:] + points[:1], strict=True):
        shapes.append(_segment(start, end, line))
    return _shape_event(look, seconds, picture, tracking_color(look.shade.first), shapes)


def _cells(look: SubtitleLook, split: Split) -> list[Box]:
    """자막이 테두리를 그리는 칸.

    비주얼라이저 칸은 `ruled`이거나 비주얼라이저 대신 사진·영상을 넣었을 때만 여기서 그린다.
    """
    layout, off = look.layout, look.outlines_off
    cells: list[tuple[OutlineArea, Box | None]] = [
        ("lyrics", split.frame),
        ("background", split.picture),
        ("background", split.closeup.box if split.closeup is not None else None),
    ]
    if split.ruled:
        cells += [("wide", layout.wide), ("square", layout.square), ("second", split.second)]
        cells += zip(SMALL_AREAS, split.small, strict=False)
    for slot, box in media_boxes(layout, look.media_slots).items():
        if slot != "closeup":
            cells.append((slot, box))
    return [box for area, box in cells if box is not None and area not in off]


def _outlines(look: SubtitleLook, seconds: float, split: Split) -> list[str]:
    cells = _cells(look, split)
    if not cells:
        return []
    resolution, line = look.resolution, look.outline_width
    # 맞닿은 두 칸의 줄이 한 자리에 겹치게 오른쪽과 아래 줄은 칸 바로 바깥에 긋는다.
    spread = line if split.ruled else 0
    origin = (min(cell[0] for cell in cells), min(cell[1] for cell in cells))
    x, y = (coordinate(value, resolution) for value in origin)
    shapes: list[str] = []
    for cell in cells:
        left, top, right, bottom = (coordinate(value, resolution) for value in cell)
        box = ((left - x) * 2, (top - y) * 2, (right - x) * 2 + spread, (bottom - y) * 2 + spread)
        shapes += _outline(box, line)
    return [_shape_event(look, seconds, (*origin, *origin), frame_color(look.shade.first), shapes)]


def frame_events(look: SubtitleLook) -> list[str]:
    split, seconds = look.layout.split, look.duration
    if split is None or seconds is None:
        return []
    events = _outlines(look, seconds, split)
    if split.gray_contrast is not None and split.picture is not None:
        events.insert(0, _tracking(look, seconds, split.picture))
    return events
