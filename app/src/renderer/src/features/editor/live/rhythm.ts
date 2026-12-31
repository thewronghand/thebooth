import { color, text, type Context, type Look } from './look'
import { EDGE, GRID, INK, LABEL, NOW, SUNG, UPCOMING, faded } from './palette'
import { NAMES, Timeline, bisectLeft, bisectRight, held, pitchClass, visibleSpans, type Box, type Note, type Scene, type Span } from './scene'
import type { SlotPainter } from './slot'
import { tempoOf } from './sound'

const LANES = 12
const AHEAD_SECONDS = 2.4
const TRAIL_SECONDS = 0.5
const INSET = 120
const MIN_LANES_WIDTH = 220
const VANISH_TOP = 6
const JUDGE_BOTTOM = 24
const EASE = 1.6
const HEAD_WIDTH = 20
const HEAD_HEIGHT = 5
const TAIL_WIDTH = 5
const MIN_HOLD_SECONDS = 0.08
const FAR_SCALE = 0.3
const TAIL = faded(UPCOMING, 0x90)

export class Rhythm implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly trail = TRAIL_SECONDS
  private readonly notes: readonly Note[]
  private readonly vx: number
  private readonly vy: number
  private readonly judge: number
  private readonly laneLeft: number
  private readonly laneRight: number
  private readonly bpm: number | null
  private readonly timeline: Timeline
  private readonly starts: number[]
  private readonly longest: number

  constructor(scene: Scene, box: Box) {
    const [left, top, right, bottom] = box
    this.box = box
    this.notes = scene.notes
    this.spans = visibleSpans(scene.notes, AHEAD_SECONDS, TRAIL_SECONDS)
    this.vx = (left + right) / 2
    this.vy = top + VANISH_TOP
    this.judge = bottom - JUDGE_BOTTOM
    const inset = Math.min(INSET, (right - left - MIN_LANES_WIDTH) / 2)
    this.laneLeft = left + inset
    this.laneRight = right - inset
    this.bpm = tempoOf(scene)
    this.timeline = new Timeline(held(scene.notes))
    this.starts = scene.notes.map((note) => note.start)
    this.longest = scene.notes.reduce((longest, note) => Math.max(longest, note.end - note.start), 0)
  }

  private laneX(lane: number, depth: number): number {
    const x = this.laneLeft + (lane + 0.5) * (this.laneRight - this.laneLeft) / LANES
    return this.vx + (x - this.vx) * depth
  }

  private heightAt(depth: number): number {
    return this.vy + (this.judge - this.vy) * depth
  }

  paint(context: Context, look: Look, moment: number): void {
    this.frame(context, look, moment)
    this.falling(context, look, moment)
    this.now(context, look, moment)
  }

  private frame(context: Context, look: Look, moment: number): void {
    const [left, , right, bottom] = this.box
    const span = this.laneRight - this.laneLeft
    context.lineCap = 'butt'
    context.beginPath()
    for (let index = 0; index <= LANES; index++) {
      context.moveTo(this.vx, this.vy)
      context.lineTo(this.laneLeft + index * span / LANES, this.judge + 6)
    }
    context.lineWidth = 1.1
    context.strokeStyle = color(look, faded(GRID, 0xD8), moment)
    context.stroke()
    context.beginPath()
    for (const depth of [0.25, 0.5, 0.75]) {
      const y = this.heightAt(depth)
      context.moveTo(this.vx + (this.laneLeft - this.vx) * depth, y)
      context.lineTo(this.vx + (this.laneRight - this.vx) * depth, y)
    }
    context.lineWidth = 1
    context.strokeStyle = color(look, faded(GRID, 0xE4), moment)
    context.stroke()
    context.fillStyle = color(look, faded(EDGE, 0x80), moment)
    context.fillRect(this.laneLeft - 20, this.judge - 0.5, span + 40, 1.4)
    const ring = color(look, faded(GRID, 0x99), moment)
    NAMES.forEach((name, lane) => {
      const x = this.laneX(lane, 1)
      context.beginPath()
      context.arc(x, this.judge, 7, 0, Math.PI * 2)
      context.lineCap = 'round'
      context.lineWidth = 1.3
      context.strokeStyle = ring
      context.stroke()
      text(context, look, [x, this.judge + 15], { body: name, size: 10, paints: faded(LABEL, 0x58), anchor: 'center' }, moment)
    })
    text(context, look, [left + 12, bottom - 12], { body: 'LEAD', size: 12, paints: LABEL }, moment)
    if (this.bpm !== null) text(context, look, [right - 12, bottom - 12], { body: `${this.bpm} BPM`, size: 12, paints: LABEL, anchor: 'right' }, moment)
  }

  private visibleNotes(moment: number): readonly Note[] {
    const first = bisectLeft(this.starts, moment - this.longest - MIN_HOLD_SECONDS)
    const last = bisectRight(this.starts, moment + AHEAD_SECONDS)
    return this.notes.slice(first, last)
  }

  private falling(context: Context, look: Look, moment: number): void {
    const tail = color(look, TAIL, moment)
    const head = color(look, SUNG, moment)
    const ink = color(look, INK, moment)
    const reach = (this.judge - this.vy) * 0.7
    for (const note of this.visibleNotes(moment)) {
      const lane = pitchClass(note.midi)
      const duration = note.end - note.start
      const length = Math.min(duration, AHEAD_SECONDS) / AHEAD_SECONDS * reach
      const tall = Math.max(length, TAIL_WIDTH)
      const hold = Math.max(duration, MIN_HOLD_SECONDS)
      if (moment < note.start) {
        const progress = 1 - (note.start - moment) / AHEAD_SECONDS
        if (progress <= 0) continue
        const depth = progress ** EASE
        const size = FAR_SCALE + (1 - FAR_SCALE) * depth
        piece(context, [this.laneX(lane, depth), this.heightAt(depth)], size, size * tall, { tail, head })
      } else if (moment < note.start + hold) {
        const left = 1 - (moment - note.start) / hold
        piece(context, [this.laneX(lane, 1), this.judge], 1, tall * left, { tail, head: ink })
      }
    }
  }

  private now(context: Context, look: Look, moment: number): void {
    const position = this.timeline.position(moment)
    if (position === null) return
    const x = this.laneX(pitchClass(this.timeline.entries[position].midi), 1)
    context.beginPath()
    context.arc(x, this.judge, 7, 0, Math.PI * 2)
    context.fillStyle = color(look, faded(SUNG, 0xA0), moment)
    context.fill()
    context.lineCap = 'round'
    context.lineWidth = 1.8
    context.strokeStyle = color(look, NOW, moment)
    context.stroke()
  }
}

function piece(context: Context, [x, y]: readonly [number, number], size: number, tall: number, { tail, head }: { tail: string; head: string }): void {
  if (tall > 0) {
    const width = TAIL_WIDTH * size
    context.fillStyle = tail
    context.fillRect(x - width / 2, y - tall, width, tall)
  }
  const width = HEAD_WIDTH * size
  const height = HEAD_HEIGHT * size
  context.fillStyle = head
  context.fillRect(x - width / 2, y - height / 2, width, height)
}
