"""네모난 칸: 노드 그래프. 부른 음높이가 노드, 이어 부른 서로 다른 두 음이 선이다.

물리는 d3-force를 그대로 옮겼다: alpha 감쇠(alphaDecay·alphaTarget), velocity Verlet
(velocityDecay 0.4), forceLink(강도 1/min(차수)), forceManyBody, forceCenter + forceX/Y,
forceCollide. 음마다 alphaTarget을 올렸다 내려(d3 드래그처럼) 그래프 전체가 출렁였다 가라앉고,
부른 음 노드에는 작은 충격을 준다. 그래프는 천천히 돌고, 커지면 칸에 맞게 부드럽게 줄어든다.
자주 오간 선일수록 진하다. 상태는 노래 처음부터 30fps로 이어 가므로 같은 음표면 같은 화면이다.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

import skia

from thebooth.visualizer.common import (
    LINGER_SECONDS,
    Box,
    Held,
    Scene,
    Timeline,
    held,
    note_name,
    visible_spans,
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
from thebooth.visualizer.slot import Slot

if TYPE_CHECKING:
    from thebooth.tone import Paints
    from thebooth.visualizer.draw import Look

FPS = 30
LEAD_SECONDS, TRAIL_SECONDS = 1.0, 2.0
EDGE_TIERS: tuple[Paints, ...] = (TEAL_FAINT, TEAL_LINE, faded(TEAL, 0x70))
EDGE_WIDTHS = (1.6, 2.3, 3.0)
STRONG_USES, BRIGHT_USES = 3, 8

# 배치(칸 기준)
HEADER = 26.0
FIT_RADIUS = 96.0
LIMIT_RADIUS = 110.0  # 무슨 일이 있어도 넘지 않는 거리(칸 안쪽 여백 7px)
MAX_GROW = 1.5
DOT_RADIUS = 3.3

# d3-force
TICKS_PER_FRAME = 2  # d3는 화면 주사율(60Hz)마다 한 틱
ALPHA_MIN = 0.001
ALPHA_DECAY = 1 - ALPHA_MIN ** (1 / 300)
VELOCITY_DECAY = 0.4
CHARGE = -45.0
DISTANCE_MIN2 = 1.0
GRAVITY = 0.05  # forceX/forceY 강도
COLLIDE_RADIUS = 7.0
LINK_DISTANCE_MAX, LINK_DISTANCE_MIN = 44.0, 36.0
CENTER_STRENGTH = 0.2  # forceCenter.strength

# 반응
NEW_NODE_ALPHA, NEW_LINK_ALPHA, NOTE_ALPHA = 0.5, 0.3, 0.12
TARGET_BUMP, TARGET_MAX, TARGET_SECONDS = 0.08, 0.3, 0.6
IMPULSE, IMPULSE_PER_SEMITONE, IMPULSE_SEMITONES = 2.2, 0.35, 7
SPAWN_OFFSET = 0.8 * LINK_DISTANCE_MAX
SPAWN_CANDIDATES = 12
SPAWN_CLEARANCE = 24.0
GROW_SECONDS = 0.18
SHRINK_RATE, GROW_RATE = 0.12, 0.035  # 화면 배율이 목표를 따라가는 프레임당 비율
DRIFT = 3.0  # 초당 도
GOLDEN_ANGLE = 2.399963

Point = tuple[float, float]


@dataclass
class Node:
    midi: int
    x: float
    y: float
    born: float
    vx: float = 0.0
    vy: float = 0.0


@dataclass
class Link:
    a: int
    b: int
    uses: int = 1

    @property
    def tier(self) -> int:
        return 2 if self.uses >= BRIGHT_USES else 1 if self.uses >= STRONG_USES else 0


@dataclass
class Simulation:
    """d3.forceSimulation과 같은 틱. 노드 좌표는 무게중심이 0인 세계 좌표다."""

    nodes: dict[int, Node] = field(default_factory=dict)
    links: dict[tuple[int, int], Link] = field(default_factory=dict)
    alpha: float = 0.0
    target_bump: float = 0.0
    target_at: float = 0.0

    def alpha_target(self, moment: float) -> float:
        return self.target_bump * math.exp(-(moment - self.target_at) / TARGET_SECONDS)

    def sing(self, index: int, midi: int, previous: int | None, moment: float) -> None:
        """음 하나가 시작될 때. 구조가 바뀌면 다시 데우고, 부른 노드에 충격을 준다."""
        heat = NOTE_ALPHA
        if midi not in self.nodes:
            self.nodes[midi] = self._spawn(index, midi, previous, moment)
            heat = NEW_NODE_ALPHA
        if previous is not None and previous != midi:
            key = (min(previous, midi), max(previous, midi))
            link = self.links.get(key)
            if link is None:
                self.links[key] = Link(*key)
                heat = max(heat, NEW_LINK_ALPHA)
            else:
                link.uses += 1
        self.alpha = max(self.alpha, heat)
        self.target_bump = min(TARGET_MAX, self.alpha_target(moment) + TARGET_BUMP)
        self.target_at = moment
        self._kick(index, midi, previous)

    def _spawn(self, index: int, midi: int, previous: int | None, moment: float) -> Node:
        """앞 음 노드 곁에 선 길이쯤 떨어뜨려 놓는다. 빈 자리 가운데 무게중심에 가까운 곳을 고른다.

        용수철이 크게 튀지 않고, 그래프 크기가 한 번에 늘지 않아 화면 배율도 갑자기 줄지 않는다.
        """
        anchor = self.nodes.get(previous) if previous is not None else None
        if anchor is None:
            return Node(midi, 0.0, 0.0, moment)
        best: tuple[float, float, float] | None = None
        for step in range(SPAWN_CANDIDATES):
            angle = index * GOLDEN_ANGLE + step * 2 * math.pi / SPAWN_CANDIDATES
            x = anchor.x + math.cos(angle) * SPAWN_OFFSET
            y = anchor.y + math.sin(angle) * SPAWN_OFFSET
            crowd = min(math.hypot(n.x - x, n.y - y) for n in self.nodes.values())
            cost = math.hypot(x, y) + (SPAWN_CLEARANCE - crowd) * 4 * (crowd < SPAWN_CLEARANCE)
            if best is None or cost < best[0]:
                best = (cost, x, y)
        assert best is not None
        return Node(midi, best[1], best[2], moment)

    def _kick(self, index: int, midi: int, previous: int | None) -> None:
        node = self.nodes[midi]
        source = self.nodes.get(previous) if previous is not None and previous != midi else None
        if source is not None:
            dx, dy = node.x - source.x, node.y - source.y
            steps = min(abs(midi - source.midi), IMPULSE_SEMITONES)
        else:
            dx, dy = node.x, node.y
            steps = 0
        length = math.hypot(dx, dy)
        if length < 1e-6:
            angle = index * GOLDEN_ANGLE
            dx, dy, length = math.cos(angle), math.sin(angle), 1.0
        power = IMPULSE + IMPULSE_PER_SEMITONE * steps
        node.vx += dx / length * power
        node.vy += dy / length * power
        if source is not None:
            source.vx -= dx / length * power * 0.5
            source.vy -= dy / length * power * 0.5

    def tick(self, moment: float) -> None:
        self.alpha += (self.alpha_target(moment) - self.alpha) * ALPHA_DECAY
        nodes = list(self.nodes.values())
        if not nodes:
            return
        self._force_link()
        self._force_many_body(nodes)
        self._force_gravity(nodes)
        self._force_collide(nodes)
        keep = 1 - VELOCITY_DECAY
        for node in nodes:
            node.vx *= keep
            node.vy *= keep
            node.x += node.vx
            node.y += node.vy
        self._force_center(nodes)

    def _force_link(self) -> None:
        degree: dict[int, int] = {}
        for link in self.links.values():
            degree[link.a] = degree.get(link.a, 0) + 1
            degree[link.b] = degree.get(link.b, 0) + 1
        for link in self.links.values():
            source, target = self.nodes[link.a], self.nodes[link.b]
            weight = min(link.uses - 1, BRIGHT_USES) / BRIGHT_USES
            distance = LINK_DISTANCE_MAX - (LINK_DISTANCE_MAX - LINK_DISTANCE_MIN) * weight
            strength = min(1.0, (1 + 0.5 * weight) / min(degree[link.a], degree[link.b]))
            dx = target.x + target.vx - source.x - source.vx
            dy = target.y + target.vy - source.y - source.vy
            length = math.hypot(dx, dy) or 1e-6
            pull = (length - distance) / length * self.alpha * strength
            dx, dy = dx * pull, dy * pull
            bias = degree[link.a] / (degree[link.a] + degree[link.b])
            target.vx -= dx * bias
            target.vy -= dy * bias
            source.vx += dx * (1 - bias)
            source.vy += dy * (1 - bias)

    def _force_many_body(self, nodes: list[Node]) -> None:
        for node in nodes:
            for other in nodes:
                if other is node:
                    continue
                dx, dy = other.x - node.x, other.y - node.y
                length2 = dx * dx + dy * dy
                if length2 < DISTANCE_MIN2:
                    length2 = math.sqrt(DISTANCE_MIN2 * max(length2, 1e-12))
                push = CHARGE * self.alpha / length2
                node.vx += dx * push
                node.vy += dy * push

    def _force_gravity(self, nodes: list[Node]) -> None:
        for node in nodes:
            node.vx -= node.x * GRAVITY * self.alpha
            node.vy -= node.y * GRAVITY * self.alpha

    def _force_collide(self, nodes: list[Node]) -> None:
        reach = COLLIDE_RADIUS * 2
        for i, node in enumerate(nodes):
            for other in nodes[i + 1 :]:
                dx = node.x + node.vx - other.x - other.vx
                dy = node.y + node.vy - other.y - other.vy
                length2 = dx * dx + dy * dy
                if length2 >= reach * reach:
                    continue
                length = math.sqrt(length2) or 1e-6
                overlap = (reach - length) / length
                node.vx += dx * overlap * 0.5
                node.vy += dy * overlap * 0.5
                other.vx -= dx * overlap * 0.5
                other.vy -= dy * overlap * 0.5

    def _force_center(self, nodes: list[Node]) -> None:
        cx = sum(n.x for n in nodes) / len(nodes)
        cy = sum(n.y for n in nodes) / len(nodes)
        for node in nodes:
            node.x -= cx * CENTER_STRENGTH
            node.y -= cy * CENTER_STRENGTH


def tonic_class(midis: list[int]) -> int:
    counts: dict[int, int] = {}
    for midi in midis:
        counts[midi % 12] = counts.get(midi % 12, 0) + 1
    return max(counts, key=lambda pc: counts[pc]) if counts else 0


class Graph(Slot):
    """노래 처음부터 `advance`를 차례로 불러야 같은 화면이 나온다."""

    def __init__(self, scene: Scene, box: Box, look: Look) -> None:
        super().__init__(scene, box, look, visible_spans(scene.notes, LEAD_SECONDS, TRAIL_SECONDS))
        self.sim = Simulation()
        self.tonic = tonic_class([note.midi for note in self.notes])
        self.timeline = Timeline(held(self.notes, LINGER_SECONDS))
        self.next_note = 0
        self.scale = MAX_GROW
        self.previous: int | None = None
        self.center = (self.width / 2, (HEADER + self.height) / 2)

    def advance(self, moment: float) -> None:
        while self.next_note < len(self.notes) and self.notes[self.next_note].start <= moment:
            note = self.notes[self.next_note]
            self.sim.sing(self.next_note, note.midi, self.previous, note.start)
            self.previous = note.midi
            self.next_note += 1
        for sub in range(TICKS_PER_FRAME):
            self.sim.tick(moment + sub / (FPS * TICKS_PER_FRAME))
        self._fit()

    def _fit(self) -> None:
        """레이아웃이 커지면 화면 배율을 부드럽게 줄인다(잘라 내지 않는다)."""
        reach = max((math.hypot(n.x, n.y) for n in self.sim.nodes.values()), default=0.0)
        goal = min(MAX_GROW, FIT_RADIUS / reach) if reach > 1e-6 else MAX_GROW
        rate = SHRINK_RATE if goal < self.scale else GROW_RATE
        self.scale += (goal - self.scale) * rate
        if reach > 1e-6:
            self.scale = min(self.scale, LIMIT_RADIUS / reach)

    def _screen(self, moment: float) -> dict[int, Point]:
        angle = math.radians(DRIFT * moment)
        cos, sin = math.cos(angle) * self.scale, math.sin(angle) * self.scale
        cx, cy = self.center
        return {
            midi: (cx + n.x * cos - n.y * sin, cy + n.x * sin + n.y * cos)
            for midi, n in self.sim.nodes.items()
        }

    def paint(self, canvas: skia.Canvas, moment: float) -> None:
        canvas.save()
        canvas.translate(self.box[0], self.box[1])
        points = self._screen(moment)
        self._draw_links(canvas, points, moment)
        self._draw_nodes(canvas, points, moment)
        position = self.timeline.position(moment)
        current = self.timeline.entries[position] if position is not None else None
        previous = (
            self.timeline.entries[position - 1].midi if position is not None and position else None
        )
        if current is not None:
            self._draw_now(canvas, points, current, previous, moment)
        label = f"NODES {len(self.sim.nodes)} · LINKS {len(self.sim.links)}"
        self.look.text(canvas, (12, 15), 11, faded(LABEL, 0x30), label, moment)
        if current is not None:
            self.look.text(
                canvas,
                (self.width - 12, 15),
                13,
                INK,
                note_name(current.midi),
                moment,
                anchor=6,
                bold=True,
            )
        canvas.restore()

    def _draw_links(self, canvas: skia.Canvas, points: dict[int, Point], moment: float) -> None:
        for tier, (paints, width) in enumerate(zip(EDGE_TIERS, EDGE_WIDTHS, strict=True)):
            path = skia.Path()
            for link in self.sim.links.values():
                if link.tier == tier:
                    path.moveTo(*points[link.a])
                    path.lineTo(*points[link.b])
            if not path.isEmpty():
                canvas.drawPath(path, self.look.stroke(paints, moment, width))

    def _draw_nodes(self, canvas: skia.Canvas, points: dict[int, Point], moment: float) -> None:
        plain, keys = self.look.fill(TEAL, moment), self.look.fill(MINT, moment)
        for midi, node in self.sim.nodes.items():
            grow = min(1.0, (moment - node.born) / GROW_SECONDS)
            radius = DOT_RADIUS * (1 - (1 - grow) ** 3)
            canvas.drawCircle(*points[midi], radius, keys if midi % 12 == self.tonic else plain)

    def _draw_now(
        self,
        canvas: skia.Canvas,
        points: dict[int, Point],
        current: Held,
        previous: int | None,
        moment: float,
    ) -> None:
        midi = current.midi
        if midi not in points:
            return
        look = self.look
        if previous is not None and previous != midi and previous in points:
            canvas.drawLine(*points[previous], *points[midi], look.stroke(SUNG, moment, 3.6))
            canvas.drawCircle(*points[previous], 7, look.stroke(faded(NOW, 0x90), moment, 2.0))
        canvas.drawCircle(*points[midi], 9, look.stroke(NOW, moment, 2.6))
        canvas.drawCircle(*points[midi], 4.1, look.fill(NOW, moment))
