"""길쭉한 칸: 리듬게임처럼 원근 레인을 따라 음표가 판정선으로 떨어진다.

레인은 음이름 열두 개(C~B)다. 음표는 부르기 `AHEAD_SECONDS` 전에 소실점 쪽에서 나타나 음표가
시작하는 순간 판정선에 닿고, 부르는 동안 그 레인의 판정 원이 켜진다.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from thebooth.visualizer.canvas import Canvas, circle, rect, ring, stroke
from thebooth.visualizer.common import (
    NAMES,
    Scene,
    fade_tag,
    held,
    panel,
    spans,
    tempo,
    wide_box,
)
from thebooth.visualizer.palette import EDGE, GRID, INK, LABEL, NOW, SUNG, UPCOMING, faded

if TYPE_CHECKING:
    from thebooth.tone import Shade
    from thebooth.video_options import Resolution

LANES = 12
AHEAD_SECONDS = 2.4
INSET = 120.0  # 판정선 양 끝이 칸 가장자리에서 떨어진 거리
VANISH_TOP = 6.0
JUDGE_BOTTOM = 24.0
SEGMENTS = 3  # 원근 가속을 직선 이동 몇 토막으로 나눠 흉내 내는지
EASE = 1.6
HEAD_WIDTH, HEAD_HEIGHT = 20.0, 5.0
SPAN_JOIN_SECONDS = 1.0
TAIL = faded(UPCOMING, 0x90)


def events(scene: Scene, resolution: Resolution, shade: Shade, opacity: int) -> list[str]:
    notes = scene.notes
    box = wide_box(scene.square is not None)
    left, top, right, bottom = box
    vx, vy = (left + right) / 2, top + VANISH_TOP
    judge = bottom - JUDGE_BOTTOM
    lane_left, lane_right = left + INSET, right - INSET

    def lane_x(lane: int, depth: float) -> float:
        """판정선에서 depth=1, 소실점에서 depth=0인 높이의 레인 가운데."""
        x = lane_left + (lane + 0.5) * (lane_right - lane_left) / LANES
        return vx + (x - vx) * depth

    def height(depth: float) -> float:
        return vy + (judge - vy) * depth

    frame, falling, now = (Canvas(resolution, shade) for _ in range(3))
    visible = spans(
        [(max(0.0, n.start - AHEAD_SECONDS), n.end + 0.5) for n in notes], SPAN_JOIN_SECONDS
    )
    bpm = tempo(notes)
    fade = fade_tag()
    for span in visible:
        panel(frame, span, box, opacity)
        edges = [
            stroke(
                vx - left,
                vy - top,
                lane_left + i * (lane_right - lane_left) / LANES - left,
                judge + 6 - top,
                1.1,
            )
            for i in range(LANES + 1)
        ]
        frame.shape("VIZPANEL", span, (left, top), faded(GRID, 0xD8), " ".join(edges), fade)
        depths = [
            stroke(
                vx + (lane_left - vx) * k - left,
                height(k) - top,
                vx + (lane_right - vx) * k - left,
                height(k) - top,
                1.0,
            )
            for k in (0.25, 0.5, 0.75)
        ]
        frame.shape("VIZPANEL", span, (left, top), faded(GRID, 0xE4), " ".join(depths), fade)
        frame.shape(
            "VIZPANEL",
            span,
            (lane_left - 20, judge - 0.5),
            faded(EDGE, 0x80),
            rect(0, 0, lane_right - lane_left + 40, 1.4),
            fade,
        )
        rings = " ".join(ring(7, 1.3, lane_x(i, 1) - left, judge - top, 24) for i in range(LANES))
        frame.shape("VIZPANEL", span, (left, top), faded(GRID, 0x99), rings, fade)
        for i, name in enumerate(NAMES):
            frame.text(
                span, (lane_x(i, 1), judge + 15), 10, faded(LABEL, 0x58), name, fade, anchor=5
            )
        frame.text(span, (left + 12, bottom - 12), 12, LABEL, "LEAD", fade)
        if bpm is not None:
            frame.text(span, (right - 12, bottom - 12), 12, LABEL, f"{bpm} BPM", fade, anchor=6)

    for note in notes:
        lane = note.midi % 12
        length = min(note.end - note.start, AHEAD_SECONDS) / AHEAD_SECONDS * (judge - vy) * 0.7
        tail, head = _tail(length), rect(-HEAD_WIDTH / 2, -HEAD_HEIGHT / 2, HEAD_WIDTH, HEAD_HEIGHT)
        appear = note.start - AHEAD_SECONDS
        for index in range(SEGMENTS):
            k1, k2 = index / SEGMENTS, (index + 1) / SEGMENTS
            t1, t2 = appear + k1 * AHEAD_SECONDS, appear + k2 * AHEAD_SECONDS
            if t2 <= 0:
                continue
            if t1 < 0:
                k1, t1 = -appear / AHEAD_SECONDS, 0.0
            d1, d2 = k1**EASE, k2**EASE
            s1, s2 = ((0.3 + 0.7 * d) * 100 for d in (d1, d2))
            source = falling.point(lane_x(lane, d1), height(d1))
            target = falling.point(lane_x(lane, d2), height(d2))
            path = f"\\move({source},{target})"
            grow = f"{falling.scaled(s1)}\\t(0,{round((t2 - t1) * 1000)},{falling.scaled(s2)})"
            for paint, drawing in ((TAIL, tail), (SUNG, head)):
                falling.add(
                    "VIZ", t1, t2, f"\\an7{path}{grow}{falling.paint((t1, t2), paint)}\\p4", drawing
                )
        hold = (note.start, note.start + max(note.end - note.start, 0.08))
        at = falling.point(lane_x(lane, 1), judge)
        held_ms = round((hold[1] - hold[0]) * 1000)
        shrink = f"{falling.zoom()}\\t(0,{held_ms},{falling.scaled(100)}\\fscy0)"
        falling.add(
            "VIZNOW", *hold, f"\\an7\\pos({at}){shrink}{falling.paint(hold, TAIL)}\\p4", tail
        )
        falling.add(
            "VIZNOW", *hold, f"\\an7\\pos({at}){falling.zoom()}{falling.paint(hold, INK)}\\p4", head
        )

    for start, end, midi in held(notes):
        x = lane_x(midi % 12, 1)
        now.shape("VIZNOW", (start, end), (x, judge), faded(SUNG, 0xA0), circle(7, sides=24))
        now.shape("VIZNOW", (start, end), (x, judge), NOW, ring(7, 1.8, sides=24))
    return [*frame.lines, *falling.lines, *now.lines]


def _tail(length: float) -> str:
    """판정선 쪽 끝이 원점인 꼬리."""
    width = 5.0
    tall = max(length, width)
    return rect(-width / 2, -tall, width, tall)
