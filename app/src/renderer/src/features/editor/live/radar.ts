import { color, text, type Context, type Look } from './look'
import { GLOW, GRID, INK, LABEL, NOW, SUNG, UPCOMING, faded, type Paints } from './palette'
import { CELL_HEIGHT, LABEL_GAP, radarLayout, type RadarLayout } from './radarLayout'
import { LINGER_SECONDS, NAMES, Timeline, bisectRight, held, levelBetween, noteName, noteRange, pitchClass, pythonFixed, roundHalfEven, smoothed, stepText, visibleSpans, type Box, type Scene, type Span } from './scene'
import { RESUME_SECONDS, type SlotPainter } from './slot'
import { tempoOf } from './sound'

const RECENT = 8
const METER_STEP = 9.4
const DOT_METER_STEP = 10
const CELL_WIDTH = 9
const PEAK_SHARE = 3 / 16
const LEAD_SECONDS = 1.5
const TRAIL_SECONDS = 2.0
const TREND_NOTES = 4
const PACE_SECONDS = 4
const SPRING_SECONDS = 0.5
const SPRING_DECAY = 0.07
const SPRING_PERIOD = 0.28
const SPRING_CARRY = 4
const AGES = [0xC8, 0x90, 0x50] as const
const LABELS = ['NOTE', 'FREQ', 'STEP', 'LINE', 'PACE'] as const
const SWEEP_BEATS = 8
const SWEEP_SECONDS = 4
const SWEEP_SLICES = 7
const SWEEP_WIDTH = 0.07
const RIPPLE_SECONDS = 0.55
const RIPPLE_GROW = 16

type Point = readonly [number, number]

function angle(midi: number): number {
  return -Math.PI / 2 + pitchClass(midi) * Math.PI / 6
}

function trend(recent: readonly number[]): string {
  const first = recent[0]
  const last = recent.at(-1)
  if (recent.length < 2 || last === first || last === undefined) return 'LEVEL'
  return last > first ? 'ASCENDING' : 'DESCENDING'
}

export class Radar implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly trail = TRAIL_SECONDS
  readonly rise = LEAD_SECONDS - RESUME_SECONDS
  private readonly low: number
  private readonly high: number
  private readonly layout: RadarLayout
  private readonly timeline: Timeline
  private readonly bpm: number | null
  private readonly starts: number[]
  private readonly levels: Float64Array
  private readonly rate: number
  private readonly step: number

  constructor(scene: Scene, box: Box, private readonly dots = false) {
    this.step = dots ? DOT_METER_STEP : METER_STEP
    this.box = box
    this.spans = visibleSpans(scene.notes, LEAD_SECONDS, TRAIL_SECONDS)
    ;[this.low, this.high] = noteRange(scene.notes)
    this.layout = radarLayout(box, this.step, dots)
    this.timeline = new Timeline(held(scene.notes, LINGER_SECONDS))
    this.bpm = tempoOf(scene)
    this.starts = scene.notes.map((note) => note.start)
    this.levels = smoothed(scene, this.spans)
    this.rate = scene.levelRate
  }

  point(midi: number): Point {
    const depth = 0.3 + 0.65 * (Math.min(Math.max(midi, this.low), this.high) - this.low) / Math.max(this.high - this.low, 1)
    const { center: [cx, cy], radius } = this.layout
    return [cx + Math.cos(angle(midi)) * radius * depth, cy + Math.sin(angle(midi)) * radius * depth]
  }

  private labelAt(index: number): Point {
    const { center: [cx, cy], radius } = this.layout
    return [cx + Math.cos(angle(index)) * (radius + LABEL_GAP), cy + Math.sin(angle(index)) * (radius + LABEL_GAP)]
  }

  readout(index: number): Point {
    return this.layout.readouts[index]
  }

  paint(context: Context, look: Look, moment: number): void {
    this.frame(context, look, moment)
    this.sweep(context, look, moment)
    this.levelMeter(context, look, moment)
    const position = this.timeline.position(moment)
    if (position !== null) this.now(context, look, moment, position)
  }

  private frame(context: Context, look: Look, moment: number): void {
    const { center: [cx, cy], radius, cells } = this.layout
    context.lineCap = 'round'
    context.lineWidth = 1.1
    context.strokeStyle = color(look, faded(GRID, 0xD0), moment)
    for (const ring of [1, 2 / 3, 1 / 3]) {
      context.beginPath()
      context.arc(cx, cy, radius * ring, 0, Math.PI * 2)
      context.stroke()
    }
    context.beginPath()
    for (let index = 0; index < 12; index++) {
      context.moveTo(cx, cy)
      context.lineTo(cx + Math.cos(angle(index)) * radius, cy + Math.sin(angle(index)) * radius)
    }
    context.lineCap = 'butt'
    context.lineWidth = 1
    context.strokeStyle = color(look, faded(GRID, 0xE0), moment)
    context.stroke()
    NAMES.forEach((name, index) => text(context, look, this.labelAt(index), { body: name, size: 11, paints: faded(LABEL, 0x50), anchor: 'center' }, moment))
    this.cells(context, cells, color(look, faded(GRID, 0xD8), moment))
    LABELS.forEach((label, index) => text(context, look, this.readout(index), { body: label, size: 10.5, paints: faded(LABEL, 0x40) }, moment))
  }

  private cells(context: Context, count: number, fill: string, first = 0): void {
    const [x, bottom] = this.layout.meter
    context.fillStyle = fill
    for (let index = first; index < count; index++) context.fillRect(x, bottom - index * this.step, CELL_WIDTH, CELL_HEIGHT)
  }

  level(moment: number): number {
    return levelBetween(this.levels, this.rate, moment)
  }

  sweepAngle(moment: number): number {
    const seconds = this.bpm !== null ? SWEEP_BEATS * 60 / this.bpm : SWEEP_SECONDS
    return -Math.PI / 2 + (moment / seconds % 1) * Math.PI * 2
  }

  private sweep(context: Context, look: Look, moment: number): void {
    const { center: [cx, cy], radius } = this.layout
    const lead = this.sweepAngle(moment)
    for (let slice = 0; slice < SWEEP_SLICES; slice++) {
      context.beginPath()
      context.moveTo(cx, cy)
      context.arc(cx, cy, radius, lead - (slice + 1) * SWEEP_WIDTH, lead - slice * SWEEP_WIDTH)
      context.lineTo(cx, cy)
      context.fillStyle = color(look, faded(UPCOMING, 0xC0), moment, undefined, (1 - slice / SWEEP_SLICES) * 0.5)
      context.fill()
    }
  }

  private levelMeter(context: Context, look: Look, moment: number): void {
    const level = this.level(moment)
    if (level <= 0) return
    const { meter: [x, bottom], cells } = this.layout
    const peak = Math.round(cells * PEAK_SHARE)
    const lit = this.dots ? Math.ceil(level * cells) : level * cells
    const top = bottom + CELL_HEIGHT - lit * this.step
    context.save()
    context.beginPath()
    context.rect(x - 1, top, CELL_WIDTH + 2, bottom + CELL_HEIGHT + 1 - top)
    context.clip()
    this.cells(context, cells - peak, color(look, SUNG, moment))
    this.cells(context, cells, color(look, INK, moment), cells - peak)
    context.restore()
  }

  needle(moment: number, position: number, carry = SPRING_CARRY): Point {
    const entries = this.timeline.entries
    const entry = entries[position]
    const target = this.point(entry.midi)
    const elapsed = moment - entry.start
    if (position === 0 || elapsed >= SPRING_SECONDS) return target
    const source = carry > 0 ? this.needle(entry.start, position - 1, carry - 1) : this.point(entries[position - 1].midi)
    const pull = 1 - Math.exp(-elapsed / SPRING_DECAY) * Math.cos(2 * Math.PI * elapsed / SPRING_PERIOD)
    return [source[0] + (target[0] - source[0]) * pull, source[1] + (target[1] - source[1]) * pull]
  }

  private now(context: Context, look: Look, moment: number, position: number): void {
    const entries = this.timeline.entries
    const entry = entries[position]
    const recent = entries.slice(Math.max(0, position - RECENT + 1), position).map((item) => this.point(item.midi))
    const needle = this.needle(moment, position)
    this.links(context, look, moment, [...recent, needle])
    const [cx, cy] = this.layout.center
    const nowColor = color(look, NOW, moment)
    const age = (moment - entry.start) / RIPPLE_SECONDS
    if (age >= 0 && age < 1) {
      const [rx, ry] = this.point(entry.midi)
      context.beginPath()
      context.arc(rx, ry, 9 + RIPPLE_GROW * (1 - (1 - age) ** 3), 0, Math.PI * 2)
      context.lineWidth = 1.3
      context.strokeStyle = color(look, NOW, moment, undefined, 0.7 * (1 - age))
      context.stroke()
    }
    const level = this.level(moment)
    context.beginPath()
    context.arc(needle[0], needle[1], 4 + 7 * level, 0, Math.PI * 2)
    context.fillStyle = color(look, faded(GLOW, roundHalfEven(0xE8 - 0x70 * level)), moment)
    context.fill()
    context.beginPath()
    context.moveTo(cx, cy)
    context.lineTo(needle[0], needle[1])
    context.lineCap = 'butt'
    context.lineWidth = 2
    context.strokeStyle = nowColor
    context.stroke()
    context.beginPath()
    context.arc(cx, cy, 2.6, 0, Math.PI * 2)
    context.fillStyle = nowColor
    context.fill()
    context.beginPath()
    context.arc(needle[0], needle[1], 9 + 3 * level, 0, Math.PI * 2)
    context.lineCap = 'round'
    context.lineWidth = 1.7
    context.stroke()
    const midi = entry.midi
    text(context, look, this.labelAt(midi), { body: NAMES[pitchClass(midi)], size: 11, paints: INK, anchor: 'center', bold: true }, moment)
    const previous = position > 0 ? entries[position - 1].midi : null
    const frequency = 440 * 2 ** ((midi - 69) / 12)
    const direction = trend(entries.slice(Math.max(0, position - TREND_NOTES), position + 1).map((item) => item.midi))
    const values: readonly (readonly [string, Paints, boolean])[] = [
      [noteName(midi), SUNG, true],
      [`${pythonFixed(frequency, 1)} Hz`, INK, false],
      [stepText(previous, midi), INK, false],
      [direction, SUNG, false],
      [this.pace(entry.start), INK, false]
    ]
    values.forEach(([body, paints, bold], row) => {
      const [x, y] = this.readout(row)
      text(context, look, [x + 38, y], { body, size: 12, paints, bold }, moment)
    })
  }

  private links(context: Context, look: Look, moment: number, points: readonly Point[]): void {
    if (points.length < 2) return
    const count = points.length - 1
    context.lineCap = 'round'
    context.lineWidth = 1.4
    AGES.forEach((transparency, age) => {
      context.beginPath()
      let drawn = false
      for (let index = 0; index < count; index++) {
        if (Math.min(AGES.length - 1, Math.floor(index * AGES.length / count)) !== age) continue
        const [before, after] = [points[index], points[index + 1]]
        context.moveTo(before[0], before[1])
        context.lineTo(after[0], after[1])
        context.moveTo(before[0] + 0.5, before[1])
        context.arc(before[0], before[1], 0.5, 0, Math.PI * 2)
        drawn = true
      }
      if (!drawn) return
      context.strokeStyle = color(look, faded(UPCOMING, transparency), moment)
      context.stroke()
    })
    const [before, after] = [points[count - 1], points[count]]
    context.beginPath()
    context.moveTo(before[0], before[1])
    context.lineTo(after[0], after[1])
    context.lineWidth = 2.4
    context.strokeStyle = color(look, SUNG, moment)
    context.stroke()
  }

  pace(moment: number): string {
    const first = bisectRight(this.starts, moment - PACE_SECONDS)
    const last = bisectRight(this.starts, moment)
    const rate = `${pythonFixed((last - first) / PACE_SECONDS, 1)}/s`
    return this.bpm !== null ? `${this.bpm} BPM · ${rate}` : rate
  }
}
