"""네모난 칸: 노드 그래프. 부른 음높이가 노드, 이어 부른 두 음이 선이다.

처음 부르는 음이 나오면 노드가, 처음 잇는 두 음이 나오면 선이 생겨 그래프가 점점 커진다. 모양은
용수철·반발력으로 자리를 잡고(구조가 바뀔 때 잠깐 움직이며 자리를 찾는다), 그래프 전체가 천천히
돌다가 음이 바뀔 때마다 음정 차만큼 돌린 듯 휙 돈다(올라가면 반시계, 내려가면 시계 방향).
자주 오간 선일수록 진하다.

매 프레임 이벤트를 만들면 자막 파일이 너무 커지므로, 구조가 그대로인 동안은 이벤트 하나에
회전(\\t의 \\frz)을 이어 붙인다.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass
from typing import TYPE_CHECKING

from thebooth.visualizer.canvas import Canvas, Span, path
from thebooth.visualizer.common import (
    SQUARE,
    Scene,
    held,
    note_name,
    panel,
    spans,
)
from thebooth.visualizer.palette import (
    INK,
    LABEL,
    MINT,
    NOW,
    SUNG,
    TEAL,
    TEAL_FAINT,
    TEAL_LINE,
    faded,
)

if TYPE_CHECKING:
    from thebooth.melody import Note
    from thebooth.tone import Paints, Shade
    from thebooth.video_options import Resolution

HEADER = 26.0
CENTER = ((SQUARE[0] + SQUARE[2]) / 2, (SQUARE[1] + HEADER + SQUARE[3]) / 2)
FIT_RADIUS = 96.0
REST_LENGTH = 40.0
ITERATIONS = 140
MAX_GROW = 1.5  # 노드가 적을 때 칸을 채우려고 키우는 최대 배율
SETTLE_SECONDS, SETTLE_FRAMES = 0.6, 12
OVERSHOOT = 1.1  # 자리를 찾을 때 살짝 지나쳤다 돌아오는 정도(0이면 지나치지 않는다)
DRIFT = 4.0  # 초당 도
KICK_PER_SEMITONE, MAX_KICK = 5.0, 30.0  # 도
KICK_SECONDS = 0.35  # 휙 돈 뒤 멈추는 시간 상수
SPIN_MARKS = (0.5, 1.2, 2.5)  # 음이 바뀐 뒤 회전 곡선을 나누는 시각(KICK_SECONDS 배)
MIN_ACCEL, MAX_ACCEL = 0.25, 4.0
STRONG_USES, BRIGHT_USES = 3, 8
SPAN_JOIN_SECONDS = 1.0
LEAD_SECONDS, TRAIL_SECONDS = 1.0, 2.0

Point = tuple[float, float]


@dataclass(frozen=True)
class _State:
    """`start`부터의 그래프. 노드는 midi, 선은 (작은 midi, 큰 midi): 횟수."""

    start: float
    positions: dict[int, Point]
    edges: dict[tuple[int, int], int]


def _layout(
    positions: dict[int, Point], edges: dict[tuple[int, int], int], seed: int
) -> dict[int, Point]:
    """용수철(선)·반발력(노드끼리)·가운데로 당기는 힘으로 자리를 다시 잡는다."""
    nodes = list(positions)
    current = dict(positions)
    jitter = random.Random(seed)
    for step in range(ITERATIONS):
        cooling = 1 - step / ITERATIONS
        forces = {node: [0.0, 0.0] for node in nodes}
        for i, a in enumerate(nodes):
            for b in nodes[i + 1 :]:
                dx, dy = current[a][0] - current[b][0], current[a][1] - current[b][1]
                distance_sq = dx * dx + dy * dy
                if distance_sq < 1e-6:
                    dx, dy, distance_sq = jitter.uniform(-1, 1), jitter.uniform(-1, 1), 1.0
                push = 900 / distance_sq
                distance = math.sqrt(distance_sq)
                forces[a][0] += dx / distance * push
                forces[a][1] += dy / distance * push
                forces[b][0] -= dx / distance * push
                forces[b][1] -= dy / distance * push
        for (a, b), _ in edges.items():
            dx, dy = current[b][0] - current[a][0], current[b][1] - current[a][1]
            distance = math.hypot(dx, dy) or 1.0
            pull = (distance - REST_LENGTH) * 0.08
            forces[a][0] += dx / distance * pull
            forces[a][1] += dy / distance * pull
            forces[b][0] -= dx / distance * pull
            forces[b][1] -= dy / distance * pull
        for node in nodes:
            fx = forces[node][0] - current[node][0] * 0.02
            fy = forces[node][1] - current[node][1] * 0.02
            limit = 6 * cooling + 0.3
            size = math.hypot(fx, fy)
            if size > limit:
                fx, fy = fx / size * limit, fy / size * limit
            current[node] = (current[node][0] + fx, current[node][1] + fy)
    cx = sum(x for x, _ in current.values()) / len(current)
    cy = sum(y for _, y in current.values()) / len(current)
    centered = {node: (x - cx, y - cy) for node, (x, y) in current.items()}
    reach = max((math.hypot(x, y) for x, y in centered.values()), default=0.0)
    scale = min(MAX_GROW, FIT_RADIUS / reach) if reach else 1.0
    return {node: (x * scale, y * scale) for node, (x, y) in centered.items()}


def _states(notes: list[Note]) -> list[_State]:
    """구조가 바뀔 때마다의 그래프. 자리를 찾아가는 중간 모습도 넣는다.

    자리를 찾는 도중에 구조가 또 바뀌면 남은 중간 모습을 버리고, 그 순간 보이던 자리에서 새 자리로
    이어 간다. 새 노드는 앞 음 노드 곁에서 나와 자리로 간다.
    """
    states: list[_State] = []
    positions: dict[int, Point] = {}
    edges: dict[tuple[int, int], int] = {}
    previous: int | None = None
    for note in notes:
        midi = note.midi
        changed = moved = False
        if midi not in positions:
            anchor = positions.get(previous, (0.0, 0.0)) if previous is not None else (0.0, 0.0)
            angle = (midi * 2.399963) % (2 * math.pi)
            positions[midi] = (anchor[0] + math.cos(angle) * 10, anchor[1] + math.sin(angle) * 10)
            changed = moved = True
        if previous is not None and previous != midi:
            key = (min(previous, midi), max(previous, midi))
            uses = edges.get(key, 0) + 1
            edges[key] = uses
            moved = moved or uses == 1
            changed = changed or uses in (1, STRONG_USES, BRIGHT_USES)
        previous = midi
        if not changed:
            continue
        frozen = dict(edges)
        pending: list[_State] = []
        while states and states[-1].start >= note.start:
            pending.append(states.pop())
        if not moved and states:
            states.append(_State(note.start, states[-1].positions, frozen))
            states.extend(_State(s.start, s.positions, frozen) for s in reversed(pending))
            continue
        before = dict(states[-1].positions) if states else {}
        spawn = dict(positions)
        after = _layout(positions, edges, midi)
        positions = dict(after)
        for frame in range(SETTLE_FRAMES):
            eased = _settle((frame + 1) / SETTLE_FRAMES)
            moment = note.start + frame * SETTLE_SECONDS / SETTLE_FRAMES
            mixed = {
                node: _mix(before.get(node, spawn[node]), point, eased)
                for node, point in after.items()
            }
            states.append(_State(moment, mixed, frozen))
    return states


def _settle(t: float) -> float:
    """처음에 빠르고 끝에서 천천히 멈춘다. 끝나기 전 살짝 지나쳤다가 돌아온다(back ease-out)."""
    k = t - 1
    return 1 + (OVERSHOOT + 1) * k**3 + OVERSHOOT * k**2


def _mix(a: Point, b: Point, t: float) -> Point:
    return a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t


class _Spin:
    """시각별 회전 각도(도). 음이 바뀔 때 음정 차만큼 휙 돌고 서서히 멈춘다."""

    def __init__(self, notes: list[Note]) -> None:
        self.kicks: list[tuple[float, float]] = []
        for before, after in zip(notes, notes[1:], strict=False):
            change = after.midi - before.midi
            if change:
                amount = min(abs(change) * KICK_PER_SEMITONE, MAX_KICK)
                self.kicks.append((after.start, math.copysign(amount, change)))
        # 휙 돈 뒤 멈춰 가는 곡선을 \\t 몇 토막으로 나눠 따라간다.
        self.marks = sorted(
            {at + KICK_SECONDS * k for at, _ in self.kicks for k in (0.0, *SPIN_MARKS)}
        )

    def angle(self, moment: float) -> float:
        total = DRIFT * moment
        for at, amount in self.kicks:
            if at > moment:
                break
            total += amount * (1 - math.exp(-(moment - at) / KICK_SECONDS))
        return total

    def tags(self, span: Span, factor: float) -> str:
        """\\org와 처음 각도, 그리고 회전 곡선을 나눈 시각마다 이어지는 \\t(\\frz).

        이벤트는 1/100초로 잘린 시각에 시작하므로 그 시각을 기준으로 각도를 구한다. 그래야 이벤트가
        바뀌는 순간 앞뒤 각도가 같다. 구간마다 가속은 실제 회전의 중간 각도에 맞춘다.
        """
        start, end = (round(moment * 100) / 100 for moment in span)
        org = f"{CENTER[0] * factor:.2f},{CENTER[1] * factor:.2f}"
        tags = f"\\org({org})\\frz{self.angle(start):.2f}"
        marks = [start, *(m for m in self.marks if start < m < end), end]
        for before, after in zip(marks, marks[1:], strict=False):
            t1, t2 = round((before - start) * 1000), round((after - start) * 1000)
            if t2 > t1:
                accel = self._accel(before, after)
                tags += f"\\t({t1},{t2},{accel:g},\\frz{self.angle(after):.2f})"
        return tags

    def _accel(self, before: float, after: float) -> float:
        """\\t 가속. 구간 가운데에서 실제 각도와 같아지는 값이다(1보다 작으면 처음에 빠르다)."""
        total = self.angle(after) - self.angle(before)
        if abs(total) < 1e-6:
            return 1.0
        done = (self.angle((before + after) / 2) - self.angle(before)) / total
        if not 0 < done < 1:
            return 1.0
        return round(min(max(math.log(done) / math.log(0.5), MIN_ACCEL), MAX_ACCEL), 2)


def _edge_lines(positions: dict[int, Point], edges: list[tuple[int, int]]) -> str:
    """선은 폭 없는 경로로 그리고 테두리(\\bord)로 굵기를 준다."""
    return path([op for a, b in edges for op in (("m", positions[a]), ("l", positions[b]))])


def _dots(positions: dict[int, Point], nodes: list[int]) -> str:
    """노드는 작은 사각형에 테두리를 둘러 둥근 점으로 보이게 한다."""
    return path(
        [
            op
            for node in nodes
            for op in (
                ("m", positions[node]),
                (
                    "l",
                    (
                        positions[node][0] + 1,
                        positions[node][1],
                        positions[node][0] + 1,
                        positions[node][1] + 1,
                        positions[node][0],
                        positions[node][1] + 1,
                    ),
                ),
            )
        ]
    )


def events(scene: Scene, resolution: Resolution, shade: Shade, opacity: int) -> list[str]:
    notes = scene.notes
    frame, shapes, now = (Canvas(resolution, shade) for _ in range(3))
    visible = spans(
        [(max(0.0, n.start - LEAD_SECONDS), n.end + TRAIL_SECONDS) for n in notes],
        SPAN_JOIN_SECONDS,
    )
    for span in visible:
        panel(frame, span, SQUARE, opacity)
    states = _states(notes)
    spin = _Spin(notes)
    counts = {pitch for pitch in (n.midi % 12 for n in notes)}
    tonic = max(counts, key=lambda pc: sum(1 for n in notes if n.midi % 12 == pc)) if counts else 0

    def line(canvas: Canvas, span: Span, paint: Paints, drawing: str, width: float) -> None:
        canvas.strokes("VIZ", span, CENTER, paint, drawing, width, spin.tags(span, canvas.factor))

    for index, state in enumerate(states):
        following = states[index + 1].start if index + 1 < len(states) else math.inf
        for span_start, span_end in visible:
            span = (max(state.start, span_start), min(following, span_end))
            if span[1] <= span[0]:
                continue
            tiers: dict[int, list[tuple[int, int]]] = {0: [], 1: [], 2: []}
            for edge, uses in state.edges.items():
                tiers[2 if uses >= BRIGHT_USES else 1 if uses >= STRONG_USES else 0].append(edge)
            for tier, paint in ((0, TEAL_FAINT), (1, TEAL_LINE), (2, faded(TEAL, 0x70))):
                if tiers[tier]:
                    line(
                        shapes,
                        span,
                        paint,
                        _edge_lines(state.positions, tiers[tier]),
                        0.8 + 0.35 * tier,
                    )
            plain = [n for n in state.positions if n % 12 != tonic]
            keys = [n for n in state.positions if n % 12 == tonic]
            for group, paint in ((plain, TEAL), (keys, MINT)):
                if group:
                    line(shapes, span, paint, _dots(state.positions, group), 2.8)

    entries = held(notes)
    starts = [state.start for state in states]
    state_index = 0
    for index, (start, end, midi) in enumerate(entries):
        while state_index + 1 < len(states) and states[state_index + 1].start <= start:
            state_index += 1
        if midi not in states[state_index].positions:
            continue
        previous = entries[index - 1][2] if index else None
        # 자리를 찾는 동안에도 지금 음 표시가 노드를 따라가게 그래프 모습마다 나눠 그린다.
        for state, following in zip(
            states[state_index:], [*starts[state_index + 1 :], math.inf], strict=True
        ):
            if state.start >= end:
                break
            span = (max(start, state.start), min(end, following))
            positions = state.positions
            if previous is not None and previous != midi and previous in positions:
                line(now, span, SUNG, _edge_lines(positions, [(previous, midi)]), 1.8)
                line(now, span, faded(NOW, 0x90), _ring(positions[previous], 7), 1.0)
            line(now, span, NOW, _ring(positions[midi], 9), 1.3)
            line(now, span, NOW, _dots(positions, [midi]), 3.6)
        span = (start, end)
        now.text(span, (SQUARE[2] - 12, SQUARE[1] + 15), 13, INK, note_name(midi), "\\b1", anchor=6)

    labels: list[tuple[float, str]] = []
    for state in states:
        label = f"NODES {len(state.positions)} · LINKS {len(state.edges)}"
        if not labels or labels[-1][1] != label:
            labels.append((state.start, label))
    for (moment, label), following in zip(
        labels, [*(m for m, _ in labels[1:]), math.inf], strict=True
    ):
        for span_start, span_end in visible:
            span = (max(moment, span_start), min(following, span_end))
            if span[1] > span[0]:
                frame.text(span, (SQUARE[0] + 12, SQUARE[1] + 15), 11, faded(LABEL, 0x30), label)
    return [*frame.lines, *shapes.lines, *now.lines]


def _ring(center: Point, radius: float, sides: int = 16) -> str:
    """테두리로 그릴 닫힌 원 경로."""
    points = [
        (
            center[0] + radius * math.cos(2 * math.pi * i / sides),
            center[1] + radius * math.sin(2 * math.pi * i / sides),
        )
        for i in range(sides + 1)
    ]
    return path([("m", points[0]), ("l", tuple(v for p in points[1:] for v in p))])
