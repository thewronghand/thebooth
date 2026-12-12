"""네모난 칸: 멜로디 트레일. 지도처럼 칸 안을 좌→우, 아래로, 우→좌로 오가며 선을 그린다.

음표 하나가 한 걸음이다. 걸음 길이는 음 길이, 줄 안의 높낮이는 음높이(곡 음역 안에서)다. 칸
아래까지 차면 지난 그림을 지우고 위에서 다시 시작한다. 오래된 선일수록 옅어진다.
"""

from __future__ import annotations

import random
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from thebooth.visualizer.canvas import Canvas, circle, ring, stroke
from thebooth.visualizer.common import (
    SQUARE,
    Scene,
    fade_tag,
    held,
    note_name,
    note_range,
    panel,
    spans,
)
from thebooth.visualizer.palette import INK, LABEL, NOW, UPCOMING, faded

if TYPE_CHECKING:
    from thebooth.melody import Note
    from thebooth.tone import Shade
    from thebooth.video_options import Resolution

MARGIN = 18.0
HEADER = 34.0
ROW_GAP = 30.0
BAND = 11.0  # 줄 가운데에서 음높이로 오르내리는 폭
STEP_PER_SECOND = 30.0
MIN_STEP = 6.0
FADE_AFTER, FADE_SECONDS = 3.0, 20.0  # 이만큼 지나면 이 시간 동안 옅어진다
FADED_ALPHA = 0xC8
SPAN_JOIN_SECONDS = 1.0
LEAD_SECONDS, TRAIL_SECONDS = 1.5, 2.0


@dataclass
class _Page:
    """한 번 칸을 다 채울 때까지의 그림. 선분은 (나타나는 시각, 그리는 데 걸리는 시간, 선)이다."""

    start: float
    end: float = 0.0
    segments: list[tuple[float, float, tuple[float, float, float, float]]] = field(
        default_factory=list
    )


Walk = tuple[float, float, float, float, float]


def _pages(notes: list[Note]) -> tuple[list[_Page], list[Walk]]:
    """페이지와, 음표마다 머리가 걷는 길(x1, y1, x2, y2, 걸리는 초)."""
    low, high = note_range(notes)
    left, right = SQUARE[0] + MARGIN, SQUARE[2] - MARGIN
    first_row = SQUARE[1] + HEADER + BAND
    last_row = SQUARE[3] - MARGIN - BAND
    pages: list[_Page] = []
    heads: list[Walk] = []
    page: _Page | None = None
    x = y = base = 0.0
    direction = 1

    def height(midi: int) -> float:
        return base + BAND - (min(max(midi, low), high) - low) / max(high - low, 1) * 2 * BAND

    for note in notes:
        if page is None or base > last_row:
            if page is not None:
                page.end = note.start
            page = _Page(note.start)
            pages.append(page)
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
    return pages, heads


def events(scene: Scene, resolution: Resolution, shade: Shade, opacity: int) -> list[str]:
    notes = scene.notes
    frame, lines, now = (Canvas(resolution, shade) for _ in range(3))
    visible = spans(
        [(max(0.0, n.start - LEAD_SECONDS), n.end + TRAIL_SECONDS) for n in notes],
        SPAN_JOIN_SECONDS,
    )
    fade = fade_tag()
    scatter = random.Random(11)
    dots = " ".join(
        circle(
            1.0,
            scatter.uniform(10, SQUARE[2] - SQUARE[0] - 10),
            scatter.uniform(30, SQUARE[3] - SQUARE[1] - 10),
            8,
        )
        for _ in range(14)
    )
    for span in visible:
        panel(frame, span, SQUARE, opacity)
        frame.shape("VIZPANEL", span, (SQUARE[0], SQUARE[1]), faded(LABEL, 0xA0), dots, fade)
        frame.text(
            span, (SQUARE[0] + 12, SQUARE[1] + 16), 11, faded(LABEL, 0x30), "MELODY TRAIL", fade
        )

    pages, heads = _pages(notes)
    fade_from, fade_to = round(FADE_AFTER * 1000), round((FADE_AFTER + FADE_SECONDS) * 1000)
    dim = f"\\t({fade_from},{fade_to},\\1a&H{FADED_ALPHA:02X}&)"
    for page in pages:
        for appear, duration, (x1, y1, x2, y2) in page.segments:
            grow = ""
            if duration > 0 and x1 != x2:
                top, bottom = min(y1, y2) - 2, max(y1, y2) + 2
                full = lines.clip((min(x1, x2), top, max(x1, x2), bottom))
                grow = lines.clip((x1, top, x1, bottom)) + f"\\t(0,{round(duration * 1000)},{full})"
            span = (appear, page.end)
            tags = f"{grow}{dim}\\fad(0,300)"
            left, top = SQUARE[0], SQUARE[1]
            drawing = stroke(x1 - left, y1 - top, x2 - left, y2 - top, 2.0)
            lines.shape("VIZ", span, (left, top), faded(UPCOMING, 0x18), drawing, tags)

    entries = held(notes)
    for index, (start, end, midi) in enumerate(entries):
        span = (start, end)
        x1, y1, x2, y2, walk = heads[index]
        path = f"\\move({now.point(x1, y1)},{now.point(x2, y2)},0,{round(walk * 1000)})"
        for paint, drawing in ((NOW, ring(5, 1.6, sides=20)), (NOW, circle(2.2, sides=10))):
            now.add(
                "VIZNOW",
                start,
                end,
                f"\\an7{path}{now.zoom()}{now.paint(span, paint)}\\p4",
                drawing,
            )
        now.text(span, (x2, y2 + 16), 13, INK, note_name(midi), "\\b1", anchor=5)
        counter = f"{note_name(midi)} · {index + 1} NOTES"
        now.text(span, (SQUARE[2] - 12, SQUARE[1] + 16), 11, faded(LABEL, 0x30), counter, anchor=6)
    return [*frame.lines, *lines.lines, *now.lines]
