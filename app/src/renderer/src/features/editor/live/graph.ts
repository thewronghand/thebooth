import { color, text, type Context, type Look } from './look'
import { INK, LABEL, MINT, NOW, SUNG, TEAL, TEAL_FAINT, TEAL_LINE, faded, type Paints } from './palette'
import { FPS, LINGER_SECONDS, Timeline, held, noteName, pitchClass, roundHalfEven, visibleSpans, type Box, type Note, type Scene, type Span } from './scene'
import type { SlotPainter } from './slot'

const LEAD_SECONDS = 1
const TRAIL_SECONDS = 2
const EDGE_TIERS: readonly Paints[] = [TEAL_FAINT, TEAL_LINE, faded(TEAL, 0x70)]
const EDGE_WIDTHS = [1.6, 2.3, 3.0] as const
const STRONG_USES = 3
const BRIGHT_USES = 8

const HEADER = 26
const FIT_RADIUS = 96
const LIMIT_RADIUS = 110
const MAX_GROW = 1.5
const DOT_RADIUS = 3.3

const TICKS_PER_FRAME = 2
const ALPHA_MIN = 0.001
const ALPHA_DECAY = 1 - ALPHA_MIN ** (1 / 300)
const VELOCITY_DECAY = 0.4
const CHARGE = -45
const DISTANCE_MIN2 = 1
const GRAVITY = 0.05
const COLLIDE_RADIUS = 7
const LINK_DISTANCE_MAX = 44
const LINK_DISTANCE_MIN = 36
const CENTER_STRENGTH = 0.2

const NEW_NODE_ALPHA = 0.5
const NEW_LINK_ALPHA = 0.3
const NOTE_ALPHA = 0.12
const TARGET_BUMP = 0.08
const TARGET_MAX = 0.3
const TARGET_SECONDS = 0.6
const IMPULSE = 2.2
const IMPULSE_PER_SEMITONE = 0.35
const IMPULSE_SEMITONES = 7
const SPAWN_OFFSET = 0.8 * LINK_DISTANCE_MAX
const SPAWN_CANDIDATES = 12
const SPAWN_CLEARANCE = 24
const GROW_SECONDS = 0.18
const SHRINK_RATE = 0.12
const GROW_RATE = 0.035
const DRIFT = 3
const GOLDEN_ANGLE = 2.399963
const SNAP = 1e-6

interface Body { midi: number; x: number; y: number; vx: number; vy: number }
interface Link { a: number; b: number; uses: number }
interface Edge { a: number; b: number; created: number; strong: number; bright: number }

export type GraphEdge = Readonly<Edge>

export interface GraphMotion {
  readonly frames: number
  readonly midis: readonly number[]
  readonly born: readonly number[]
  readonly edges: readonly GraphEdge[]
  readonly nodeCounts: Int32Array
  readonly noteCounts: Int32Array
  readonly scales: Float64Array
  readonly positions: Float64Array
}

type Point = readonly [number, number]

class Simulation {
  readonly nodes = new Map<number, Body>()
  readonly edges: Edge[] = []
  private readonly links = new Map<string, { link: Link; edge: Edge }>()
  private alpha = 0
  private targetBump = 0
  private targetAt = 0

  private alphaTarget(moment: number): number {
    return this.targetBump * Math.exp(-(moment - this.targetAt) / TARGET_SECONDS)
  }

  sing(index: number, midi: number, previous: number | null, moment: number): void {
    let heat = NOTE_ALPHA
    if (!this.nodes.has(midi)) {
      this.nodes.set(midi, this.spawn(index, midi, previous))
      heat = NEW_NODE_ALPHA
    }
    if (previous !== null && previous !== midi) {
      const a = Math.min(previous, midi)
      const b = Math.max(previous, midi)
      const key = `${a},${b}`
      const known = this.links.get(key)
      if (!known) {
        const edge: Edge = { a, b, created: index, strong: Infinity, bright: Infinity }
        this.links.set(key, { link: { a, b, uses: 1 }, edge })
        this.edges.push(edge)
        heat = Math.max(heat, NEW_LINK_ALPHA)
      } else {
        known.link.uses += 1
        if (known.link.uses === STRONG_USES) known.edge.strong = index
        if (known.link.uses === BRIGHT_USES) known.edge.bright = index
      }
    }
    this.alpha = Math.max(this.alpha, heat)
    this.targetBump = Math.min(TARGET_MAX, this.alphaTarget(moment) + TARGET_BUMP)
    this.targetAt = moment
    this.kick(index, midi, previous)
  }

  private spawn(index: number, midi: number, previous: number | null): Body {
    const anchor = previous !== null ? this.nodes.get(previous) : undefined
    if (!anchor) return { midi, x: 0, y: 0, vx: 0, vy: 0 }
    let best: readonly [number, number, number] = [Infinity, anchor.x, anchor.y]
    for (let step = 0; step < SPAWN_CANDIDATES; step++) {
      const angle = index * GOLDEN_ANGLE + step * 2 * Math.PI / SPAWN_CANDIDATES
      const x = anchor.x + Math.cos(angle) * SPAWN_OFFSET
      const y = anchor.y + Math.sin(angle) * SPAWN_OFFSET
      let crowd = Infinity
      for (const node of this.nodes.values()) crowd = Math.min(crowd, Math.hypot(node.x - x, node.y - y))
      const cost = Math.hypot(x, y) + (SPAWN_CLEARANCE - crowd) * 4 * (crowd < SPAWN_CLEARANCE ? 1 : 0)
      if (step === 0 || cost < best[0]) best = [cost, x, y]
    }
    return { midi, x: best[1], y: best[2], vx: 0, vy: 0 }
  }

  private kick(index: number, midi: number, previous: number | null): void {
    const node = this.nodes.get(midi)
    if (!node) return
    const source = previous !== null && previous !== midi ? this.nodes.get(previous) : undefined
    let dx = source ? node.x - source.x : node.x
    let dy = source ? node.y - source.y : node.y
    const steps = source ? Math.min(Math.abs(midi - source.midi), IMPULSE_SEMITONES) : 0
    let length = Math.hypot(dx, dy)
    if (length < 1e-6) {
      const angle = index * GOLDEN_ANGLE
      dx = Math.cos(angle)
      dy = Math.sin(angle)
      length = 1
    }
    const power = IMPULSE + IMPULSE_PER_SEMITONE * steps
    node.vx += dx / length * power
    node.vy += dy / length * power
    if (source) {
      source.vx -= dx / length * power * 0.5
      source.vy -= dy / length * power * 0.5
    }
  }

  tick(moment: number): void {
    this.alpha += (this.alphaTarget(moment) - this.alpha) * ALPHA_DECAY
    const nodes = [...this.nodes.values()]
    if (nodes.length === 0) return
    this.forceLink()
    this.forceManyBody(nodes)
    this.forceGravity(nodes)
    this.forceCollide(nodes)
    const keep = 1 - VELOCITY_DECAY
    for (const node of nodes) {
      node.vx *= keep
      node.vy *= keep
      node.x += node.vx
      node.y += node.vy
    }
    this.forceCenter(nodes)
  }

  private forceLink(): void {
    const degree = new Map<number, number>()
    for (const { link } of this.links.values()) {
      degree.set(link.a, (degree.get(link.a) ?? 0) + 1)
      degree.set(link.b, (degree.get(link.b) ?? 0) + 1)
    }
    for (const { link } of this.links.values()) {
      const source = this.nodes.get(link.a)
      const target = this.nodes.get(link.b)
      if (!source || !target) continue
      const degreeA = degree.get(link.a) ?? 1
      const degreeB = degree.get(link.b) ?? 1
      const weight = Math.min(link.uses - 1, BRIGHT_USES) / BRIGHT_USES
      const distance = LINK_DISTANCE_MAX - (LINK_DISTANCE_MAX - LINK_DISTANCE_MIN) * weight
      const strength = Math.min(1, (1 + 0.5 * weight) / Math.min(degreeA, degreeB))
      const dx = target.x + target.vx - source.x - source.vx
      const dy = target.y + target.vy - source.y - source.vy
      const length = Math.hypot(dx, dy) || 1e-6
      const pull = (length - distance) / length * this.alpha * strength
      const bias = degreeA / (degreeA + degreeB)
      target.vx -= dx * pull * bias
      target.vy -= dy * pull * bias
      source.vx += dx * pull * (1 - bias)
      source.vy += dy * pull * (1 - bias)
    }
  }

  private forceManyBody(nodes: readonly Body[]): void {
    for (const node of nodes) {
      for (const other of nodes) {
        if (other === node) continue
        const dx = other.x - node.x
        const dy = other.y - node.y
        let length2 = dx * dx + dy * dy
        if (length2 < DISTANCE_MIN2) length2 = Math.sqrt(DISTANCE_MIN2 * Math.max(length2, 1e-12))
        const push = CHARGE * this.alpha / length2
        node.vx += dx * push
        node.vy += dy * push
      }
    }
  }

  private forceGravity(nodes: readonly Body[]): void {
    for (const node of nodes) {
      node.vx -= node.x * GRAVITY * this.alpha
      node.vy -= node.y * GRAVITY * this.alpha
    }
  }

  private forceCollide(nodes: readonly Body[]): void {
    const reach = COLLIDE_RADIUS * 2
    for (let first = 0; first < nodes.length; first++) {
      const node = nodes[first]
      for (let second = first + 1; second < nodes.length; second++) {
        const other = nodes[second]
        const dx = node.x + node.vx - other.x - other.vx
        const dy = node.y + node.vy - other.y - other.vy
        const length2 = dx * dx + dy * dy
        if (length2 >= reach * reach) continue
        const length = Math.sqrt(length2) || 1e-6
        const overlap = (reach - length) / length
        node.vx += dx * overlap * 0.5
        node.vy += dy * overlap * 0.5
        other.vx -= dx * overlap * 0.5
        other.vy -= dy * overlap * 0.5
      }
    }
  }

  private forceCenter(nodes: readonly Body[]): void {
    let cx = 0
    let cy = 0
    for (const node of nodes) { cx += node.x; cy += node.y }
    cx /= nodes.length
    cy /= nodes.length
    for (const node of nodes) {
      node.x -= cx * CENTER_STRENGTH
      node.y -= cy * CENTER_STRENGTH
    }
  }
}

export function frameCount(spans: readonly Span[]): number {
  const end = spans.reduce((last, span) => Math.max(last, span[1]), 0)
  return Math.max(1, roundHalfEven(end * FPS) + 1)
}

export function simulate(notes: readonly Note[], frames: number): GraphMotion {
  const sim = new Simulation()
  const midis: number[] = []
  const born: number[] = []
  const total = new Set(notes.map((note) => note.midi)).size
  const nodeCounts = new Int32Array(frames)
  const noteCounts = new Int32Array(frames)
  const scales = new Float64Array(frames)
  const positions = new Float64Array(frames * total * 2)
  let next = 0
  let previous: number | null = null
  let scale = MAX_GROW
  for (let frame = 0; frame < frames; frame++) {
    const moment = frame / FPS
    while (next < notes.length && notes[next].start <= moment) {
      const note = notes[next]
      if (!sim.nodes.has(note.midi)) { midis.push(note.midi); born.push(note.start) }
      sim.sing(next, note.midi, previous, note.start)
      previous = note.midi
      next += 1
    }
    for (let sub = 0; sub < TICKS_PER_FRAME; sub++) sim.tick(moment + sub / (FPS * TICKS_PER_FRAME))
    let reach = 0
    for (const node of sim.nodes.values()) reach = Math.max(reach, Math.hypot(node.x, node.y))
    const goal = reach > 1e-6 ? Math.min(MAX_GROW, FIT_RADIUS / reach) : MAX_GROW
    scale += (goal - scale) * (goal < scale ? SHRINK_RATE : GROW_RATE)
    if (reach > 1e-6) scale = Math.min(scale, LIMIT_RADIUS / reach)
    nodeCounts[frame] = sim.nodes.size
    noteCounts[frame] = next
    scales[frame] = scale
    let offset = frame * total * 2
    for (const node of sim.nodes.values()) {
      positions[offset] = node.x
      positions[offset + 1] = node.y
      offset += 2
    }
  }
  return { frames, midis, born, edges: sim.edges, nodeCounts, noteCounts, scales, positions }
}

export function tonicClass(midis: readonly number[]): number {
  const counts = new Map<number, number>()
  for (const midi of midis) counts.set(pitchClass(midi), (counts.get(pitchClass(midi)) ?? 0) + 1)
  let best = 0
  let most = 0
  for (const [pc, count] of counts) if (count > most) { best = pc; most = count }
  return best
}

export function edgeTier(edge: GraphEdge, notes: number): number {
  return edge.bright < notes ? 2 : edge.strong < notes ? 1 : 0
}

export class Graph implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly motion: GraphMotion
  private readonly tonic: number
  private readonly timeline: Timeline
  private readonly center: Point
  private readonly width: number
  private readonly slots: ReadonlyMap<number, number>

  constructor(scene: Scene, box: Box) {
    this.box = box
    this.spans = visibleSpans(scene.notes, LEAD_SECONDS, TRAIL_SECONDS)
    this.motion = simulate(scene.notes, frameCount(this.spans))
    this.tonic = tonicClass(scene.notes.map((note) => note.midi))
    this.timeline = new Timeline(held(scene.notes, LINGER_SECONDS))
    this.width = box[2] - box[0]
    this.center = [this.width / 2, (HEADER + box[3] - box[1]) / 2]
    this.slots = new Map(this.motion.midis.map((midi, index) => [midi, index]))
  }

  frame(moment: number): { index: number; mix: number } {
    const spot = Math.max(0, moment * FPS)
    const index = Math.floor(spot + SNAP)
    if (index >= this.motion.frames - 1) return { index: this.motion.frames - 1, mix: 0 }
    const mix = spot - index
    return { index, mix: mix < SNAP ? 0 : mix }
  }

  points(moment: number): Point[] {
    const { index, mix } = this.frame(moment)
    const { nodeCounts, scales, positions, midis } = this.motion
    const stride = midis.length * 2
    const blend = (values: Float64Array, offset: number, step: number) =>
      mix > 0 ? values[offset] + (values[offset + step] - values[offset]) * mix : values[offset]
    const scale = blend(scales, index, 1)
    const angle = DRIFT * moment * (Math.PI / 180)
    const cos = Math.cos(angle) * scale
    const sin = Math.sin(angle) * scale
    const [cx, cy] = this.center
    return Array.from({ length: nodeCounts[index] }, (_, node): Point => {
      const x = blend(positions, index * stride + node * 2, stride)
      const y = blend(positions, index * stride + node * 2 + 1, stride)
      return [cx + x * cos - y * sin, cy + x * sin + y * cos]
    })
  }

  paint(context: Context, look: Look, moment: number): void {
    const notes = this.motion.noteCounts[this.frame(moment).index]
    const edges = this.motion.edges.filter((edge) => edge.created < notes)
    const points = this.points(moment)
    context.save()
    context.translate(this.box[0], this.box[1])
    this.links(context, look, moment, points, edges, notes)
    this.nodes(context, look, moment, points)
    const position = this.timeline.position(moment)
    const entries = this.timeline.entries
    const current = position !== null ? entries[position] : null
    if (current) this.now(context, look, moment, points, current.midi, position ? entries[position - 1].midi : null)
    text(context, look, [12, 15], 11, faded(LABEL, 0x30), `NODES ${points.length} · LINKS ${edges.length}`, moment)
    if (current) text(context, look, [this.width - 12, 15], 13, INK, noteName(current.midi), moment, 'right', true)
    context.restore()
  }

  private point(points: readonly Point[], midi: number): Point | undefined {
    const slot = this.slots.get(midi)
    return slot !== undefined ? points[slot] : undefined
  }

  private links(context: Context, look: Look, moment: number, points: readonly Point[], edges: readonly GraphEdge[], notes: number): void {
    context.lineCap = 'round'
    EDGE_TIERS.forEach((paints, level) => {
      context.beginPath()
      let drawn = false
      for (const edge of edges) {
        const a = this.point(points, edge.a)
        const b = this.point(points, edge.b)
        if (edgeTier(edge, notes) !== level || !a || !b) continue
        context.moveTo(a[0], a[1])
        context.lineTo(b[0], b[1])
        drawn = true
      }
      if (!drawn) return
      context.lineWidth = EDGE_WIDTHS[level]
      context.strokeStyle = color(look, paints, moment)
      context.stroke()
    })
  }

  private nodes(context: Context, look: Look, moment: number, points: readonly Point[]): void {
    const plain = color(look, TEAL, moment)
    const keys = color(look, MINT, moment)
    points.forEach(([x, y], index) => {
      const grow = Math.min(1, (moment - this.motion.born[index]) / GROW_SECONDS)
      context.beginPath()
      context.arc(x, y, DOT_RADIUS * (1 - (1 - grow) ** 3), 0, Math.PI * 2)
      context.fillStyle = pitchClass(this.motion.midis[index]) === this.tonic ? keys : plain
      context.fill()
    })
  }

  private now(context: Context, look: Look, moment: number, points: readonly Point[], midi: number, previous: number | null): void {
    const here = this.point(points, midi)
    if (!here) return
    const before = previous !== null && previous !== midi ? this.point(points, previous) : undefined
    context.lineCap = 'round'
    if (before) {
      context.beginPath()
      context.moveTo(before[0], before[1])
      context.lineTo(here[0], here[1])
      context.lineWidth = 3.6
      context.strokeStyle = color(look, SUNG, moment)
      context.stroke()
      this.ring(context, before, 7, 2, color(look, faded(NOW, 0x90), moment))
    }
    const nowColor = color(look, NOW, moment)
    this.ring(context, here, 9, 2.6, nowColor)
    context.beginPath()
    context.arc(here[0], here[1], 4.1, 0, Math.PI * 2)
    context.fillStyle = nowColor
    context.fill()
  }

  private ring(context: Context, [x, y]: Point, radius: number, width: number, stroke: string): void {
    context.beginPath()
    context.arc(x, y, radius, 0, Math.PI * 2)
    context.lineWidth = width
    context.strokeStyle = stroke
    context.stroke()
  }
}
