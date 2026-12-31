import { LIMIT_RADIUS, frameCount, simulate, type GraphEdge, type GraphMotion } from './graphMotion'
import { color, text, type Context, type Look } from './look'
import { INK, LABEL, MINT, NOW, SUNG, TEAL, TEAL_FAINT, TEAL_LINE, faded, type Paints } from './palette'
import { FPS, LINGER_SECONDS, Timeline, held, noteName, pitchClass, visibleSpans, type Box, type Scene, type Span } from './scene'
import { RESUME_SECONDS, type SlotPainter } from './slot'

const LEAD_SECONDS = 1
const TRAIL_SECONDS = 2
const EDGE_TIERS: readonly Paints[] = [TEAL_FAINT, TEAL_LINE, faded(TEAL, 0x70)]
const EDGE_WIDTHS = [1.6, 2.3, 3.0] as const

const HEADER = 26
const SIDE_SPACE = 40
const VERTICAL_SPACE = HEADER + 14
const DOT_RADIUS = 3.3
const GROW_SECONDS = 0.18
const DRIFT = 3
const SNAP = 1e-6

type Point = readonly [number, number]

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
  readonly trail = TRAIL_SECONDS
  readonly rise = LEAD_SECONDS - RESUME_SECONDS
  readonly motion: GraphMotion
  private readonly tonic: number
  private readonly timeline: Timeline
  private readonly center: Point
  private readonly width: number
  private readonly stretch: Point
  private readonly slots: ReadonlyMap<number, number>

  constructor(scene: Scene, box: Box) {
    this.box = box
    this.spans = visibleSpans(scene.notes, LEAD_SECONDS, TRAIL_SECONDS)
    this.motion = simulate(scene.notes, frameCount(this.spans))
    this.tonic = tonicClass(scene.notes.map((note) => note.midi))
    this.timeline = new Timeline(held(scene.notes, LINGER_SECONDS))
    this.width = box[2] - box[0]
    this.center = [this.width / 2, (HEADER + box[3] - box[1]) / 2]
    this.stretch = [(this.width - SIDE_SPACE) / (2 * LIMIT_RADIUS), (box[3] - box[1] - VERTICAL_SPACE) / (2 * LIMIT_RADIUS)]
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
    const [wide, tall] = this.stretch
    return Array.from({ length: nodeCounts[index] }, (_, node): Point => {
      const x = blend(positions, index * stride + node * 2, stride)
      const y = blend(positions, index * stride + node * 2 + 1, stride)
      return [cx + x * cos * wide - y * sin * wide, cy + x * sin * tall + y * cos * tall]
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
    text(context, look, [12, 15], { body: `NODES ${points.length} · LINKS ${edges.length}`, size: 11, paints: faded(LABEL, 0x30) }, moment)
    if (current) text(context, look, [this.width - 12, 15], { body: noteName(current.midi), size: 13, paints: INK, anchor: 'right', bold: true }, moment)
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
