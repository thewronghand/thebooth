"""음표를 영상 아래 띠에서 흐르는 막대로 그린다(ASS 그리기).

막대는 오른쪽에서 왼쪽으로 일정한 속도로 흐르고, 음표가 시작하는 순간 왼쪽 끝이 재생선에 닿는다.
재생선 오른쪽은 부를 음, 왼쪽은 부른 음이다. 같은 막대를 두 색으로 겹쳐 그리고 재생선에서 자른다.
"""

from __future__ import annotations

import math
from typing import TYPE_CHECKING

from thebooth.video_options import Resolution, coordinate, dimensions, scale, timestamp

if TYPE_CHECKING:
    from thebooth.melody import Note

# 720p 기준 좌표. 세 줄 가사의 아래쪽 자막 박스가 589에서 끝나므로 띠는 그 아래에 둔다.
BAND_TOP = 596
BARS_TOP = 610
BARS_BOTTOM = 704
LINE_X = 320
SPEED = 165.0  # 초당 px
BAR_HEIGHT = 12.0
BAR_RADIUS = 4.0
BAR_GAP = 2.0  # 이어지는 음표 사이 틈
MIN_BAR_WIDTH = 8.0
MIN_SEMITONES = 12  # 음역이 좁은 곡에서 반음 차이가 과장되지 않게 하는 최소 범위
SPAN_JOIN_SECONDS = 1.0  # 이보다 짧은 빈틈에서는 띠를 껐다 켜지 않는다
FADE_MS = 200


def styles(resolution: Resolution) -> str:
    """부를 음(BAR)·부른 음(BARSUNG)·재생선(BARLINE) 스타일."""
    outline = scale(resolution)
    return "".join(
        f"Style: {name},Arial,20,{color},{color},&H90000000,&H00000000,"
        f"0,0,0,0,100,100,0,0,1,{border:g},0,7,0,0,0,1\n"
        for name, color, border in (
            ("BAR", "&HA8FFFFFF", outline),
            ("BARSUNG", "&H00EBBB99", outline),
            ("BARLINE", "&H30F4E6DC", 0.0),
        )
    )


def _range(notes: list[Note]) -> tuple[float, float]:
    """잘못 잡힌 음 몇 개가 전체 높이를 누르지 않게 위아래 2%는 끝에 붙인다."""
    midi = sorted(note.midi for note in notes)
    last = len(midi) - 1
    low, high = float(midi[math.floor(last * 0.02)]), float(midi[math.ceil(last * 0.98)])
    missing = MIN_SEMITONES - (high - low)
    return (low - missing / 2, high + missing / 2) if missing > 0 else (low, high)


def _rounded(width: float, height: float, radius: float) -> str:
    """\\p4(1/8px) 좌표의 둥근 사각형."""
    r = min(radius, width / 2, height / 2)
    k = r * 0.55228475
    points: tuple[tuple[str, tuple[float, ...]], ...] = (
        ("m", (r, 0)),
        ("l", (width - r, 0)),
        ("b", (width - r + k, 0, width, r - k, width, r)),
        ("l", (width, height - r)),
        ("b", (width, height - r + k, width - r + k, height, width - r, height)),
        ("l", (r, height)),
        ("b", (r - k, height, 0, height - r + k, 0, height - r)),
        ("l", (0, r)),
        ("b", (0, r - k, r - k, 0, r, 0)),
    )
    return " ".join(f"{op} " + " ".join(str(round(v * 8)) for v in values) for op, values in points)


def _spans(intervals: list[tuple[float, float]]) -> list[tuple[float, float]]:
    spans: list[tuple[float, float]] = []
    for start, end in sorted(intervals):
        if spans and start - spans[-1][1] < SPAN_JOIN_SECONDS:
            spans[-1] = (spans[-1][0], max(spans[-1][1], end))
        else:
            spans.append((start, end))
    return spans


def _event(style: str, start: float, end: float, tags: str, drawing: str) -> str:
    return (
        f"Dialogue: 0,{timestamp(start)},{timestamp(end)},{style},,0,0,0,,"
        f"{{\\an7{tags}}}{drawing}{{\\p0}}"
    )


def events(notes: list[Note], resolution: Resolution, *, box: bool) -> list[str]:
    """음표 막대 이벤트. 가사보다 먼저 넣으면 같은 레이어에서 가사 아래에 그려진다."""
    if not notes:
        return []
    factor = scale(resolution)
    width, height = dimensions(resolution)
    line = coordinate(LINE_X, resolution)
    speed = SPEED * factor
    low, high = _range(notes)
    top, bottom = BARS_TOP * factor, (BARS_BOTTOM - BAR_HEIGHT) * factor
    bars: list[str] = []
    visible: list[tuple[float, float]] = []
    for note in notes:
        length = max((note.end - note.start) * speed - BAR_GAP * factor, MIN_BAR_WIDTH * factor)
        passed = note.start + length / speed
        enter = max(0.0, note.start - (width - line) / speed)
        leave = passed + line / speed
        visible.append((enter, leave))
        level = (min(max(note.midi, low), high) - low) / (high - low)
        y = bottom - level * (bottom - top)
        drawing = _rounded(length, BAR_HEIGHT * factor, BAR_RADIUS * factor)
        for style, begin, end, left, right in (
            ("BAR", enter, passed, line, width),
            ("BARSUNG", note.start, leave, 0, line),
        ):
            # 이벤트 시각은 1/100초로 잘리므로 자른 시각에서 위치를 다시 구한다.
            first, last = math.floor(begin * 100) / 100, math.ceil(end * 100) / 100
            x1, x2 = (line + (note.start - at) * speed for at in (first, last))
            tags = f"\\move({x1:.2f},{y:.2f},{x2:.2f},{y:.2f})\\clip({left},0,{right},{height})\\p4"
            bars.append(_event(style, first, last, tags, drawing))
    band, frame = [], []
    band_top = coordinate(BAND_TOP, resolution)
    line_top, line_bottom = (coordinate(v, resolution) for v in (BARS_TOP - 4, BARS_BOTTOM + 4))
    line_width = coordinate(2, resolution)
    for start, end in _spans(visible):
        fade = f"\\fad({FADE_MS},{FADE_MS})\\p1"
        if box:
            area = f"m 0 0 l {width} 0 {width} {height - band_top} 0 {height - band_top}"
            band.append(_event("BOX", start, end, f"\\pos(0,{band_top}){fade}", area))
        rule = f"m 0 0 l {line_width} 0 {line_width} {line_bottom - line_top}"
        rule += f" 0 {line_bottom - line_top}"
        left = line - line_width // 2
        frame.append(_event("BARLINE", start, end, f"\\pos({left},{line_top}){fade}", rule))
    return [*band, *bars, *frame]
