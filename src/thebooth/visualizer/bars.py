"""길쭉한 칸: 피아노 롤처럼 흐르는 음정 막대.

막대는 일정한 속도로 왼쪽으로 흐르고, 음표가 시작하는 순간 왼쪽 끝이 재생선에 닿는다. 재생선
오른쪽은 부를 음, 왼쪽은 부른 음이라 같은 막대를 두 색으로 겹쳐 그리고 재생선에서 자른다.
부르는 동안에는 그 막대가 빛나고, 그 음의 가로줄과 왼쪽 음이름이 밝아진다.
"""

from __future__ import annotations

import math
from typing import TYPE_CHECKING

from thebooth.visualizer.canvas import Box, Canvas, Span, rect, rounded
from thebooth.visualizer.common import (
    Scene,
    fade_tag,
    held,
    note_name,
    note_range,
    panel,
    spans,
    wide_box,
)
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

if TYPE_CHECKING:
    from collections.abc import Callable

    from thebooth.tone import Shade
    from thebooth.video_options import Resolution

AXIS = 40.0  # 칸 왼쪽에서 음이름 축까지
LINE = 170.0  # 음이름 축에서 재생선까지
PADDING = 10.0
SPEED = 120.0  # 초당 px
BAR_GAP = 1.0
MIN_BAR_WIDTH = 4.0
SPAN_JOIN_SECONDS = 1.0
BLACK_KEYS = (1, 3, 6, 8, 10)
SUNG_BAR = faded(SUNG, 0x30)


def events(scene: Scene, resolution: Resolution, shade: Shade, opacity: int) -> list[str]:
    notes = scene.notes
    box = wide_box(scene.square is not None)
    left, top, right, bottom = box
    axis, roll_right = left + AXIS, right - PADDING
    line = axis + LINE
    low, high = note_range(notes)
    lowest, highest = math.floor(low) - 1, math.ceil(high) + 1
    row = (bottom - top - 2 * PADDING) / (highest - lowest + 1)

    def level(midi: float) -> float:
        clamped = min(max(midi, lowest), highest)
        return bottom - PADDING - (clamped - lowest + 0.5) * row

    lead, trail = (roll_right - line) / SPEED, (line - axis) / SPEED
    visible = [(max(0.0, note.start - lead), note.end + trail) for note in notes]
    frame, flowing, now = (Canvas(resolution, shade) for _ in range(3))
    for span in spans(visible, SPAN_JOIN_SECONDS):
        panel(frame, span, box, opacity)
        _grid(frame, span, box, (lowest, highest), level, row)
        now.shape(
            "VIZNOW",
            span,
            (line - 0.9, top + 6),
            faded(NOW, 0x30),
            rect(0, 0, 1.8, bottom - top - 12),
            fade_tag(),
        )

    ahead, behind = (line, top, roll_right, bottom), (axis, top, line, bottom)
    whole = (axis, top, roll_right, bottom)
    for note in notes:
        width = max((note.end - note.start) * SPEED - BAR_GAP, MIN_BAR_WIDTH)
        height = row * 0.84
        y = level(note.midi) - height / 2
        shape = rounded(width, height) if height >= 3 else rect(0, 0, width, height)
        passed = note.start + width / SPEED
        flow = (line, SPEED)
        flowing.flow(
            "VIZ",
            (max(0.0, note.start - lead), passed),
            note.start,
            flow,
            y,
            ahead,
            UPCOMING,
            shape,
        )
        flowing.flow(
            "VIZ", (note.start, passed + trail), note.start, flow, y, behind, SUNG_BAR, shape
        )
        hit = (note.start, max(note.end, note.start + 0.08))
        glow = f"\\blur{3 * flowing.factor:g}"
        flowing.flow(
            "VIZNOW",
            hit,
            note.start,
            (line + 2, SPEED),
            y - 2,
            whole,
            GLOW,
            rounded(width + 4, height + 4),
            glow,
        )
        flowing.flow("VIZNOW", hit, note.start, flow, y, whole, NOW, shape)

    for start, end, midi in held(notes):
        span = (start, end)
        y = level(midi)
        now.shape(
            "VIZNOW", span, (axis, y - row / 2), HIGHLIGHT, rect(0, 0, roll_right - axis, row)
        )
        now.shape(
            "VIZNOW", span, (axis, y - 0.5), HIGHLIGHT_LINE, rect(0, 0, roll_right - axis, 1.3)
        )
        now.text(span, (left + 8, y), 12, NOW, note_name(midi), "\\b1")
        now.text(span, (line + 6, y - row - 7), 14, INK, note_name(midi), "\\b1")
    return [*frame.lines, *flowing.lines, *now.lines]


def _grid(
    canvas: Canvas,
    span: Span,
    box: Box,
    midi_range: tuple[int, int],
    level: Callable[[float], float],
    row: float,
) -> None:
    left, top, right, _ = box
    axis, width = left + AXIS, right - PADDING - left - AXIS
    fade = fade_tag()
    bands = [
        rect(0, level(m) - row / 2 - top, width, row)
        for m in range(midi_range[0], midi_range[1] + 1)
        if m % 12 in BLACK_KEYS
    ]
    if bands:
        canvas.shape("VIZPANEL", span, (axis, top), BAND, " ".join(bands), fade)
    lines = [
        rect(0, level(m) + row / 2 - top, width, 1.0)
        for m in range(midi_range[0], midi_range[1] + 1)
        if m % 12
    ]
    if lines:
        canvas.shape("VIZPANEL", span, (axis, top), GRID, " ".join(lines), fade)
    for midi in range(midi_range[0], midi_range[1] + 1):
        if midi % 12 == 0:
            canvas.shape(
                "VIZPANEL",
                span,
                (axis, top),
                OCTAVE,
                rect(0, level(midi) + row / 2 - top, width, 1.3),
                fade,
            )
            canvas.text(span, (left + 8, level(midi)), 12, LABEL, note_name(midi), fade)
