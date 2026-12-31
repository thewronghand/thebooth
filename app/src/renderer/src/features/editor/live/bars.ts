import { clipTo, color, pill, text, type Context, type Look } from './look'
import { dividedEnd, repeatStart } from './noteGap'
import { BAND, GLOW, GRID, HIGHLIGHT, HIGHLIGHT_LINE, INK, LABEL, NOW, OCTAVE, SUNG, UPCOMING, faded } from './palette'
import { Timeline, bisectLeft, bisectRight, held, noteName, noteRange, pitchClass, visibleSpans, type Box, type Note, type Scene, type Span } from './scene'
import type { SlotPainter } from './slot'

const AXIS = 40
const LINE = 170
const PADDING = 10
const SPEED = 120
const BAR_GAP = 1
const MIN_BAR_WIDTH = 4
const REPEAT_GAP = 2.5
const MIN_REPEAT_WIDTH = 2
const MIN_HIT_SECONDS = 0.08
const GLOW_SIGMA = 2
const GLOW_SHIFT = 10000
const BLACK_KEYS: readonly number[] = [1, 3, 6, 8, 10]
const SUNG_BAR = faded(SUNG, 0x30)
const OPAQUE = '#000'

function barWidth({ start, end, midi }: Note, next: Note | undefined): number {
  const width = Math.max((end - start) * SPEED - BAR_GAP, MIN_BAR_WIDTH)
  const repeat = repeatStart([start, end, midi], next && [next.start, next.end, next.midi])
  return dividedEnd(0, width, (repeat - start) * SPEED, REPEAT_GAP, MIN_REPEAT_WIDTH)
}

export class Bars implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly flow = SPEED
  private readonly bars: readonly (Note & { width: number })[]
  private readonly axis: number
  private readonly rollRight: number
  private readonly line: number
  private readonly lead: number
  private readonly trail: number
  private readonly lowest: number
  private readonly highest: number
  private readonly row: number
  private readonly timeline: Timeline
  private readonly starts: number[]
  private readonly longest: number

  constructor(scene: Scene, box: Box) {
    const [left, top, right, bottom] = box
    this.box = box
    this.bars = scene.notes.map((note, index) => ({ ...note, width: barWidth(note, scene.notes[index + 1]) }))
    this.axis = left + AXIS
    this.rollRight = right - PADDING
    this.line = this.axis + LINE
    this.lead = (this.rollRight - this.line) / SPEED
    this.trail = (this.line - this.axis) / SPEED
    this.spans = visibleSpans(scene.notes, this.lead, this.trail)
    const [low, high] = noteRange(scene.notes)
    this.lowest = Math.floor(low) - 1
    this.highest = Math.ceil(high) + 1
    this.row = (bottom - top - 2 * PADDING) / (this.highest - this.lowest + 1)
    this.timeline = new Timeline(held(scene.notes))
    this.starts = scene.notes.map((note) => note.start)
    this.longest = scene.notes.reduce((longest, note) => Math.max(longest, note.end - note.start), 0)
  }

  private level(midi: number): number {
    const clamped = Math.min(Math.max(midi, this.lowest), this.highest)
    return this.box[3] - PADDING - (clamped - this.lowest + 0.5) * this.row
  }

  paint(context: Context, look: Look, moment: number): void {
    this.grid(context, look, moment)
    this.flowing(context, look, moment)
    this.now(context, look, moment)
  }

  private grid(context: Context, look: Look, moment: number): void {
    const row = this.row
    const width = this.rollRight - this.axis
    context.fillStyle = color(look, BAND, moment)
    for (let midi = this.lowest; midi <= this.highest; midi++) {
      if (BLACK_KEYS.includes(pitchClass(midi))) context.fillRect(this.axis, this.level(midi) - row / 2, width, row)
    }
    const grid = color(look, GRID, moment)
    const octave = color(look, OCTAVE, moment)
    for (let midi = this.lowest; midi <= this.highest; midi++) {
      const y = this.level(midi) + row / 2
      if (pitchClass(midi) !== 0) {
        context.fillStyle = grid
        context.fillRect(this.axis, y, width, 1)
      } else {
        context.fillStyle = octave
        context.fillRect(this.axis, y, width, 1.3)
        text(context, look, [this.box[0] + 8, this.level(midi)], { body: noteName(midi), size: 12, paints: LABEL }, moment)
      }
    }
  }

  private visibleBars(moment: number): readonly (Note & { width: number })[] {
    const first = bisectLeft(this.starts, moment - this.trail - this.longest)
    const last = bisectRight(this.starts, moment + this.lead)
    return this.bars.slice(first, last)
  }

  private flowing(context: Context, look: Look, moment: number): void {
    const { line, rollRight, axis } = this
    const [, top, , bottom] = this.box
    const upcoming = color(look, UPCOMING, moment)
    const sung = color(look, SUNG_BAR, moment)
    const now = color(look, NOW, moment)
    const glow = color(look, GLOW, moment)
    const height = this.row * 0.84
    const scale = context.getTransform().a
    for (const note of this.visibleBars(moment)) {
      const { width } = note
      const x = line + (note.start - moment) * SPEED
      const y = this.level(note.midi) - height / 2
      const hit = note.start <= moment && moment < Math.max(note.end, note.start + MIN_HIT_SECONDS)
      for (const [from, to, fill] of [[line, rollRight, upcoming], [axis, line, sung]] as const) {
        context.save()
        clipTo(context, from, top, to, bottom)
        context.beginPath()
        pill(context, x, y, width, height)
        context.fillStyle = fill
        context.fill()
        context.restore()
      }
      if (!hit) continue
      context.save()
      clipTo(context, axis, top, rollRight, bottom)
      // 외부 제약: Canvas에는 그림자만 그리는 방법이 없고, shadowBlur·shadowOffsetX는 변환을 받지 않는 장치 픽셀 값이며 번짐 σ는 shadowBlur의 절반이다(filter: blur()는 같은 모양이지만 전체 화면에서 프레임당 수 ms가 든다). 그림자 알파에는 도형 채움 알파가 곱해지므로 도형은 불투명하게 채운다.
      context.beginPath()
      pill(context, x - 2 - GLOW_SHIFT, y - 2, width + 4, height + 4)
      context.fillStyle = OPAQUE
      context.shadowColor = glow
      context.shadowBlur = 2 * GLOW_SIGMA * scale
      context.shadowOffsetX = GLOW_SHIFT * scale
      context.fill()
      context.shadowColor = 'transparent'
      context.shadowBlur = 0
      context.shadowOffsetX = 0
      context.beginPath()
      pill(context, x, y, width, height)
      context.fillStyle = now
      context.fill()
      context.restore()
    }
  }

  private now(context: Context, look: Look, moment: number): void {
    const row = this.row
    const [, top, , bottom] = this.box
    context.fillStyle = color(look, faded(NOW, 0x30), moment)
    context.fillRect(this.line - 0.9, top + 6, 1.8, bottom - top - 12)
    const position = this.timeline.position(moment)
    if (position === null) return
    const midi = this.timeline.entries[position].midi
    const y = this.level(midi)
    const width = this.rollRight - this.axis
    context.fillStyle = color(look, HIGHLIGHT, moment)
    context.fillRect(this.axis, y - row / 2, width, row)
    context.fillStyle = color(look, HIGHLIGHT_LINE, moment)
    context.fillRect(this.axis, y - 0.5, width, 1.3)
    const name = noteName(midi)
    text(context, look, [this.box[0] + 8, y], { body: name, size: 12, paints: NOW, bold: true }, moment)
    text(context, look, [this.line + 6, y - row - 7], { body: name, size: 14, paints: INK, bold: true }, moment)
  }
}
