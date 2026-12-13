import { color, text, type Context, type Look } from './look'
import { INK, LABEL, NOW, UPCOMING, faded } from './palette'
import { LINGER_SECONDS, Timeline, bisectRight, held, noteName, noteRange, roundHalfEven, visibleSpans, type Box, type Note, type Scene, type Span } from './scene'
import type { SlotPainter } from './slot'

const MARGIN = 18
const HEADER = 34
const ROW_GAP = 30
const BAND = 11
const STEP_PER_SECOND = 30
const MIN_STEP = 6
const LINE_WIDTH = 2
const FADE_AFTER = 3
const FADE_SECONDS = 20
const FRESH_ALPHA = 0x18
const FADED_ALPHA = 0xC8
const PAGE_FADE_SECONDS = 0.3
const LEAD_SECONDS = 1.5
const TRAIL_SECONDS = 2
const STARS = 14
const STAR_SEED = 11

export type Line = readonly [x1: number, y1: number, x2: number, y2: number]
export interface Segment { readonly appear: number; readonly duration: number; readonly line: Line }
export interface Page { readonly start: number; end: number; readonly segments: Segment[] }
export type Walk = readonly [x1: number, y1: number, x2: number, y2: number, seconds: number]

export function pages(notes: readonly Note[], box: Box): { pages: Page[]; heads: Walk[] } {
  const [low, high] = noteRange(notes)
  const left = box[0] + MARGIN
  const right = box[2] - MARGIN
  const firstRow = box[1] + HEADER + BAND
  const lastRow = box[3] - MARGIN - BAND
  const result: Page[] = []
  const heads: Walk[] = []
  let page: Page | null = null
  let x = 0
  let y = 0
  let base = 0
  let direction = 1
  const height = (midi: number) => base + BAND - (Math.min(Math.max(midi, low), high) - low) / Math.max(high - low, 1) * 2 * BAND
  for (const note of notes) {
    if (page === null || base > lastRow) {
      if (page !== null) page.end = note.start
      page = { start: note.start, end: 0, segments: [] }
      result.push(page)
      x = left
      base = firstRow
      direction = 1
      y = height(note.midi)
    }
    const segments = page.segments
    const target = height(note.midi)
    if (target !== y) {
      segments.push({ appear: note.start, duration: 0, line: [x, y, x, target] })
      y = target
    }
    const length = Math.max(MIN_STEP, (note.end - note.start) * STEP_PER_SECOND)
    let following = x + direction * length
    if (following < left || following > right) {
      const edge = direction > 0 ? right : left
      const duration = (note.end - note.start) * Math.abs(edge - x) / length
      segments.push({ appear: note.start, duration, line: [x, y, edge, y] })
      base += ROW_GAP
      const turn = note.start + duration
      segments.push({ appear: turn, duration: 0, line: [edge, y, edge, height(note.midi)] })
      const rest = Math.max(MIN_STEP, length - Math.abs(edge - x))
      x = edge
      y = height(note.midi)
      direction = -direction
      following = x + direction * Math.min(rest, right - left)
      segments.push({ appear: turn, duration: Math.max(note.end - turn, 0), line: [x, y, following, y] })
    } else {
      segments.push({ appear: note.start, duration: note.end - note.start, line: [x, y, following, y] })
    }
    const last = segments[segments.length - 1]
    heads.push([...last.line, last.duration])
    x = following
  }
  if (page !== null) page.end = notes[notes.length - 1].end + TRAIL_SECONDS
  return { pages: result, heads }
}

export function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let mixed = state
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

export class Trail implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly pages: readonly Page[]
  readonly heads: readonly Walk[]
  readonly stars: readonly (readonly [number, number])[]
  private readonly starts: number[]
  private readonly timeline: Timeline

  constructor(scene: Scene, box: Box) {
    this.box = box
    this.spans = visibleSpans(scene.notes, LEAD_SECONDS, TRAIL_SECONDS)
    ;({ pages: this.pages, heads: this.heads } = pages(scene.notes, box))
    this.starts = this.pages.map((page) => page.start)
    this.timeline = new Timeline(held(scene.notes, LINGER_SECONDS))
    const random = seeded(STAR_SEED)
    const uniform = (low: number, high: number) => low + (high - low) * random()
    const [left, top, right, bottom] = box
    this.stars = Array.from({ length: STARS }, () => [left + uniform(10, right - left - 10), top + uniform(30, bottom - top - 10)] as const)
  }

  head(moment: number, position: number): readonly [number, number] {
    const entry = this.timeline.entries[position]
    const [x1, y1, x2, y2, walk] = this.heads[entry.order]
    const done = walk <= 0 ? 1 : Math.min(1, Math.max(0, (moment - entry.start) / walk))
    return [x1 + (x2 - x1) * done, y1 + (y2 - y1) * done]
  }

  paint(context: Context, look: Look, moment: number): void {
    const [left, top, right] = this.box
    context.fillStyle = color(look, faded(LABEL, 0xA0), moment)
    for (const [x, y] of this.stars) {
      context.beginPath()
      context.arc(x, y, 1, 0, Math.PI * 2)
      context.fill()
    }
    text(context, look, [left + 12, top + 16], 11, faded(LABEL, 0x30), 'MELODY TRAIL', moment)
    this.lines(context, look, moment)
    const position = this.timeline.position(moment)
    if (position === null) return
    const entry = this.timeline.entries[position]
    const [x, y] = this.head(moment, position)
    const nowColor = color(look, NOW, moment)
    context.beginPath()
    context.arc(x, y, 5, 0, Math.PI * 2)
    context.lineCap = 'round'
    context.lineWidth = 1.6
    context.strokeStyle = nowColor
    context.stroke()
    context.beginPath()
    context.arc(x, y, 2.2, 0, Math.PI * 2)
    context.fillStyle = nowColor
    context.fill()
    const name = noteName(entry.midi)
    const [, , x2, y2] = this.heads[entry.order]
    text(context, look, [x2, y2 + 16], 13, INK, name, moment, 'center', true)
    text(context, look, [right - 12, top + 16], 11, faded(LABEL, 0x30), `${name} · ${entry.order + 1} NOTES`, moment, 'right')
  }

  private lines(context: Context, look: Look, moment: number): void {
    const index = bisectRight(this.starts, moment) - 1
    if (index < 0 || moment >= this.pages[index].end) return
    const page = this.pages[index]
    const closing = Math.min(1, (page.end - moment) / PAGE_FADE_SECONDS)
    context.lineCap = 'square'
    context.lineWidth = LINE_WIDTH
    for (const { appear, duration, line: [x1, y1, x2, y2] } of page.segments) {
      if (appear > moment) continue
      const age = Math.min(1, Math.max(0, (moment - appear - FADE_AFTER) / FADE_SECONDS))
      const alpha = roundHalfEven(FRESH_ALPHA + (FADED_ALPHA - FRESH_ALPHA) * age)
      const done = (moment - appear) / duration
      const drawing = duration > 0 && moment < appear + duration
      context.beginPath()
      context.moveTo(x1, y1)
      context.lineTo(drawing ? x1 + (x2 - x1) * done : x2, drawing ? y1 + (y2 - y1) * done : y2)
      context.strokeStyle = color(look, faded(UPCOMING, alpha), moment, undefined, closing)
      context.stroke()
    }
  }
}
