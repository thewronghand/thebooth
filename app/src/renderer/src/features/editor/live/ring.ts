import { color, text, type Context, type Look } from './look'
import { GRID, INK, LABEL, SUNG, UPCOMING, faded } from './palette'
import { pitchClass, visibleSpans, type Box, type Scene, type Span } from './scene'
import { STEADY_LEAD, STEADY_TRAIL, type SlotPainter } from './slot'
import { Beats } from './sound'

const RADIUS_SHARE = 0.43
const GRID_RINGS = [0.42, 0.58, 0.74, 0.9] as const
const HAND = [0.34, 1.08] as const
const ARC_PIECE = Math.PI / 4
const ROOMY_RADIUS = 80
const MARGIN = 10
const SMALL_TEXT = 10

type Circle = readonly [x: number, y: number, radius: number]
interface Arc { from: number; to: number; share: number }

function turn(progress: number): number {
  return progress * Math.PI * 2 - Math.PI / 2
}

function sweep(context: Context, x: number, y: number, radius: number, from: number, to: number): void {
  const [start, end] = [turn(from), turn(to)]
  const pieces = Math.max(1, Math.ceil((end - start) / ARC_PIECE))
  context.moveTo(x + Math.cos(start) * radius, y + Math.sin(start) * radius)
  for (let piece = 0; piece < pieces; piece++) {
    context.arc(x, y, radius, start + (end - start) * piece / pieces, start + (end - start) * (piece + 1) / pieces)
  }
}

export class Ring implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly trail = STEADY_TRAIL
  readonly steady = true
  private readonly beats: Beats
  private readonly bars = new Map<number, Arc[]>()

  constructor(scene: Scene, box: Box) {
    this.box = box
    this.spans = visibleSpans(scene.notes, STEADY_LEAD, STEADY_TRAIL)
    this.beats = new Beats(scene.notes, scene.sound)
    for (const { start, end, midi } of scene.notes) {
      const [from, to] = [this.beats.bar(start), this.beats.bar(end)]
      for (let bar = Math.floor(from); bar < to; bar++) {
        const arc = { from: Math.max(0, from - bar), to: Math.min(1, to - bar), share: 0.5 + pitchClass(midi) / 12 * 0.4 }
        const arcs = this.bars.get(bar)
        if (arcs) arcs.push(arc)
        else this.bars.set(bar, [arc])
      }
    }
  }

  paint(context: Context, look: Look, moment: number): void {
    const [left, top, right, bottom] = this.box
    const [x, y, radius] = [(left + right) / 2, (top + bottom) / 2, Math.min(right - left, bottom - top) * RADIUS_SHARE]
    const at = this.beats.bar(moment)
    const bar = Math.floor(at)
    context.lineCap = 'butt'
    context.lineWidth = 1
    context.strokeStyle = color(look, faded(GRID, 0xC0), moment)
    for (const share of GRID_RINGS) {
      context.beginPath()
      context.arc(x, y, radius * share, 0, Math.PI * 2)
      context.stroke()
    }
    this.progress(context, look, moment, [x, y, radius], at - bar)
    this.melody(context, look, moment, [x, y, radius], bar, at - bar)
    const angle = turn(at - bar)
    context.beginPath()
    context.moveTo(x + Math.cos(angle) * radius * HAND[0], y + Math.sin(angle) * radius * HAND[0])
    context.lineTo(x + Math.cos(angle) * radius * HAND[1], y + Math.sin(angle) * radius * HAND[1])
    context.lineWidth = 2
    context.strokeStyle = color(look, INK, moment)
    context.stroke()
    this.labels(context, look, moment, [x, y, radius], bar + 1)
  }

  private progress(context: Context, look: Look, moment: number, [x, y, radius]: Circle, done: number): void {
    context.lineWidth = 3
    for (const [from, to, strength] of [[0, done, 1], [done, 1, 0.35]] as const) {
      if (to <= from) continue
      context.beginPath()
      sweep(context, x, y, radius, from, to)
      context.strokeStyle = color(look, SUNG, moment, undefined, strength)
      context.stroke()
    }
  }

  private melody(context: Context, look: Look, moment: number, [x, y, radius]: Circle, bar: number, done: number): void {
    const arcs = this.bars.get(bar) ?? []
    context.lineWidth = radius < ROOMY_RADIUS ? 4 : 6
    for (const [paints, until] of [[UPCOMING, 1], [SUNG, done]] as const) {
      const shown = arcs.filter(({ from }) => from < until)
      if (shown.length === 0) continue
      context.beginPath()
      for (const { from, to, share } of shown) sweep(context, x, y, radius * share, from, Math.min(to, until))
      context.strokeStyle = color(look, paints, moment)
      context.stroke()
    }
  }

  private labels(context: Context, look: Look, moment: number, [x, y, radius]: Circle, bar: number): void {
    const pace = `${this.beats.bpm} BPM`
    text(context, look, [x, y], { body: String(bar), size: radius * HAND[0], paints: INK, anchor: 'center', bold: true }, moment)
    if (radius >= ROOMY_RADIUS) {
      const gap = radius * 0.24
      text(context, look, [x, y - gap], { body: 'BAR', size: SMALL_TEXT, paints: LABEL, anchor: 'center' }, moment)
      text(context, look, [x, y + gap], { body: pace, size: SMALL_TEXT, paints: SUNG, anchor: 'center' }, moment)
      return
    }
    const [left, top, right, bottom] = this.box
    const wide = right - left > bottom - top
    text(context, look, [wide ? left + MARGIN : x, bottom - MARGIN], { body: pace, size: SMALL_TEXT, paints: SUNG, anchor: wide ? 'left' : 'center' }, moment)
  }
}
