"""네모난 칸: 레이더. 음이름 열두 방향에 최근 음을 점으로 찍고 선으로 잇는다.

점이 가운데서 떨어진 거리는 음높이(곡 음역 안에서)다. 오른쪽은 보컬 음량 막대, 아래는 지금 음의
수치(음이름·주파수·음정 차·선율 방향·빠르기)다.
"""

from __future__ import annotations

import math
from typing import TYPE_CHECKING

from thebooth.visualizer.canvas import Canvas, circle, dot, polyline, rect, ring, stroke
from thebooth.visualizer.common import (
    LEVEL_RATE,
    NAMES,
    SQUARE,
    Scene,
    fade_tag,
    held,
    level_at,
    note_name,
    note_range,
    panel,
    spans,
    step_text,
    tempo,
)
from thebooth.visualizer.palette import GRID, INK, LABEL, NOW, SUNG, UPCOMING, faded

if TYPE_CHECKING:
    from thebooth.melody import Note
    from thebooth.tone import Shade
    from thebooth.video_options import Resolution

RADIUS = 76.0
CENTER = (SQUARE[0] + 100.0, SQUARE[1] + 104.0)
RECENT = 8  # 잇는 최근 음 개수
METER_X, METER_BOTTOM = SQUARE[2] - 26.0, SQUARE[1] + 178.0
METER_CELLS, METER_STEP = 16, 9.4
READOUT_TOP = SQUARE[1] + 202.0
SPAN_JOIN_SECONDS = 1.0
LEAD_SECONDS, TRAIL_SECONDS = 1.5, 1.5
TREND_NOTES = 4
PACE_SECONDS = 4.0
METER_CHUNK_SECONDS = 8.0
# 최근 음 선의 진하기 단계(오래된 것부터)
AGES = (0xC8, 0x90, 0x50)


def _angle(midi: int) -> float:
    """C가 12시, 반음마다 30도(시계 방향)."""
    return -math.pi / 2 + (midi % 12) * math.pi / 6


def events(scene: Scene, resolution: Resolution, shade: Shade, opacity: int) -> list[str]:
    notes = scene.notes
    low, high = note_range(notes)
    cx, cy = CENTER

    def point(midi: int) -> tuple[float, float]:
        depth = 0.3 + 0.65 * (min(max(midi, low), high) - low) / max(high - low, 1)
        return math.cos(_angle(midi)) * RADIUS * depth, math.sin(_angle(midi)) * RADIUS * depth

    frame, now = Canvas(resolution, shade), Canvas(resolution, shade)
    visible = spans(
        [(max(0.0, n.start - LEAD_SECONDS), n.end + TRAIL_SECONDS) for n in notes],
        SPAN_JOIN_SECONDS,
    )
    fade = fade_tag()
    for span in visible:
        panel(frame, span, SQUARE, opacity)
        rings = " ".join(ring(RADIUS * k, 1.1) for k in (1, 2 / 3, 1 / 3))
        frame.shape("VIZPANEL", span, CENTER, faded(GRID, 0xD0), rings, fade)
        spokes = " ".join(
            stroke(0, 0, math.cos(_angle(i)) * RADIUS, math.sin(_angle(i)) * RADIUS, 1.0)
            for i in range(12)
        )
        frame.shape("VIZPANEL", span, CENTER, faded(GRID, 0xE0), spokes, fade)
        for i, name in enumerate(NAMES):
            at = (
                cx + math.cos(_angle(i)) * (RADIUS + 13),
                cy + math.sin(_angle(i)) * (RADIUS + 13),
            )
            frame.text(span, at, 11, faded(LABEL, 0x50), name, fade, anchor=5)
        cells = " ".join(rect(0, -i * METER_STEP, 9, 6) for i in range(METER_CELLS))
        frame.shape("VIZPANEL", span, (METER_X, METER_BOTTOM), faded(GRID, 0xD8), cells, fade)
        for index, label in enumerate(("NOTE", "FREQ", "STEP", "LINE", "PACE")):
            frame.text(span, _readout(index), 10.5, faded(LABEL, 0x40), label, fade)
    _meter(scene, now, visible)

    bpm = tempo(notes)
    entries = held(notes)
    for index, (start, end, midi) in enumerate(entries):
        span = (start, end)
        recent = [m for _, _, m in entries[max(0, index - RECENT + 1) : index + 1]]
        _links(now, span, [point(m) for m in recent])
        x, y = point(midi)
        now.shape("VIZNOW", span, CENTER, NOW, stroke(0, 0, x, y, 2.0))
        now.shape("VIZNOW", span, CENTER, NOW, circle(2.6, sides=12))
        now.shape("VIZNOW", span, CENTER, NOW, ring(9, 1.7, x, y, 24))
        at = (
            cx + math.cos(_angle(midi)) * (RADIUS + 13),
            cy + math.sin(_angle(midi)) * (RADIUS + 13),
        )
        now.text(span, at, 11, INK, NAMES[midi % 12], "\\b1", anchor=5)
        previous = entries[index - 1][2] if index else None
        frequency = 440 * 2 ** ((midi - 69) / 12)
        values = (
            (note_name(midi), SUNG, "\\b1"),
            (f"{frequency:.1f} Hz", INK, ""),
            (step_text(previous, midi), INK, ""),
            (_trend([m for _, _, m in entries[max(0, index - TREND_NOTES) : index + 1]]), SUNG, ""),
            (_pace(notes, start, bpm), INK, ""),
        )
        for row, (text, paint, tags) in enumerate(values):
            x0, y0 = _readout(row)
            now.text(span, (x0 + 38, y0), 12, paint, text, tags)
    return [*frame.lines, *now.lines]


def _readout(index: int) -> tuple[float, float]:
    """두 칸씩 세 줄. 마지막 PACE는 한 줄을 다 쓴다."""
    column, row = index % 2, index // 2
    return SQUARE[0] + 14 + column * 124, READOUT_TOP + row * 20


def _links(canvas: Canvas, span: tuple[float, float], points: list[tuple[float, float]]) -> None:
    """최근 음을 잇는 선과 점. 오래된 것일수록 옅게, 단계별로 묶어 그린다."""
    if len(points) < 2:
        return
    count = len(points) - 1
    groups: list[list[str]] = [[] for _ in AGES]
    for index, (before, after) in enumerate(zip(points, points[1:], strict=False)):
        age = min(len(AGES) - 1, index * len(AGES) // count)
        groups[age].append(polyline(before, after))
        groups[age].append(dot(*before))
    for age, group in enumerate(groups):
        if group:
            canvas.strokes("VIZ", span, CENTER, faded(UPCOMING, AGES[age]), " ".join(group), 1.4)
    canvas.strokes("VIZ", span, CENTER, SUNG, polyline(points[-2], points[-1]), 2.4)


def _trend(recent: list[int]) -> str:
    if len(recent) < 2 or recent[-1] == recent[0]:
        return "LEVEL"
    return "ASCENDING" if recent[-1] > recent[0] else "DESCENDING"


def _pace(notes: list[Note], moment: float, bpm: int | None) -> str:
    """지난 몇 초 동안 초당 음 수와 어림 빠르기."""
    count = sum(1 for note in notes if moment - PACE_SECONDS < note.start <= moment)
    rate = f"{count / PACE_SECONDS:.1f}/s"
    return f"{bpm} BPM · {rate}" if bpm is not None else rate


def _meter(scene: Scene, canvas: Canvas, visible: list[tuple[float, float]]) -> None:
    """보컬 음량 막대. 칸 전체를 그려 두고 켜진 높이만큼 \\clip을 \\t로 바꾼다.

    올라갈 땐 바로, 내려갈 땐 천천히 따라간다. 이벤트 하나가 너무 길어지지 않게 나눠 만든다.
    """
    step = 1 / LEVEL_RATE
    split = [rect(0, -i * METER_STEP, 9, 6) for i in range(METER_CELLS)]
    low, peak = " ".join(split[: METER_CELLS - 3]), " ".join(split[METER_CELLS - 3 :])
    for begin, end in visible:
        smooth = 0.0
        moment = begin
        while moment < end:
            finish = min(end, moment + METER_CHUNK_SECONDS)
            changes: list[tuple[float, int]] = []
            lit = -1
            cursor = moment
            while cursor < finish:
                target = level_at(scene, cursor)
                smooth = target if target > smooth else smooth * 0.82 + target * 0.18
                cells = round(smooth * METER_CELLS)
                if cells != lit:
                    changes.append((cursor, cells))
                    lit = cells
                cursor += step
            tags = _clip_chain(canvas, (moment, finish), changes)
            canvas.shape("VIZ", (moment, finish), (METER_X, METER_BOTTOM), SUNG, low, tags)
            canvas.shape("VIZ", (moment, finish), (METER_X, METER_BOTTOM), INK, peak, tags)
            moment = finish


def _clip_chain(canvas: Canvas, span: tuple[float, float], changes: list[tuple[float, int]]) -> str:
    def clip(cells: int) -> str:
        top = (
            METER_BOTTOM + 6 - cells * METER_STEP + (METER_STEP - 6) if cells else METER_BOTTOM + 7
        )
        return canvas.clip((METER_X - 1, top, METER_X + 10, METER_BOTTOM + 7))

    first = changes[0][1] if changes else 0
    tags = clip(first)
    for moment, cells in changes[1:]:
        at = round((moment - span[0]) * 1000)
        tags += f"\\t({at},{at + 1},{clip(cells)})"
    return tags
