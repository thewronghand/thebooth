import { clipTo, color, text, type Context, type Look } from './look'
import { GLOW, INK, LABEL, NOW, UPCOMING, faded } from './palette'
import { LINGER_SECONDS, Timeline, bisectLeft, bisectRight, held, levelBetween, noteName, noteRange, roundHalfEven, smoothed, visibleSpans, type Box, type Held, type Note, type Scene, type Span } from './scene'
import type { SlotPainter } from './slot'
import { CAMERA_SECONDS, HEADER, trailLayout, type TrailLayout } from './trailLayout'

const MIN_STEP = 10
const BULGE = 16
const TURN_SECONDS = 0.2
const LINE_WIDTH = 2.4
const FADE_AFTER = 3
const FADE_SECONDS = 20
const FRESH_ALPHA = 0x18
const FADED_ALPHA = 0xC8
const EDGE_FADE = 34
const GLOW_SECONDS = 1.6
const GLOW_LAYERS = [[10, 0.12], [5, 0.3]] as const
const LEAD_SECONDS = 1.5
const TRAIL_SECONDS = 2
const RECENT_MARKS = 4
const MARK_GAP = 11
const MARK_SHIFT = 10
const RECENT_ALPHA = 0x60
const RECENT_ALPHA_STEP = 0x24
const RIPPLE_SECONDS = 0.5
const RIPPLE_GROW = 14
const POP_SECONDS = 0.18
const POP = 0.3
const STARS = 14
const STAR_AREA = 260 * 260
const STAR_SEED = 11
const STAR_DRIFT = 0.3
const TWINKLE = 1.7
const SWAP_SECONDS = 0.6

type Point = readonly [number, number]
export type Line = readonly [x1: number, y1: number, x2: number, y2: number]
export interface Segment { readonly appear: number; readonly duration: number; readonly line: Line; readonly bend: number }
export interface Mark { readonly order: number; readonly midi: number; readonly at: Point; readonly label: Point }
export interface Row { readonly at: number; readonly base: number }
interface View { readonly page: Page; readonly camera: number; readonly shown: number }
export interface Page {
  readonly start: number
  readonly segments: Segment[]
  readonly rows: Row[]
  readonly marks: Mark[]
  readonly appears: number[]
  readonly rowStarts: number[]
  readonly orders: number[]
}

function ease(progress: number): number {
  const clamped = Math.min(1, Math.max(0, progress))
  return 1 - (1 - clamped) ** 3
}

export function along([x1, y1, x2, y2]: Line, bend: number, part: number): { tip: Point; control: Point } {
  const control: Point = [x1 + bend, (y1 + y2) / 2]
  if (bend === 0) return { tip: [x1 + (x2 - x1) * part, y1 + (y2 - y1) * part], control }
  const near: Point = [x1 + (control[0] - x1) * part, y1 + (control[1] - y1) * part]
  const far: Point = [control[0] + (x2 - control[0]) * part, control[1] + (y2 - control[1]) * part]
  return { tip: [near[0] + (far[0] - near[0]) * part, near[1] + (far[1] - near[1]) * part], control: near }
}

function progress({ appear, duration }: Segment, moment: number): number {
  return duration > 0 ? Math.min(1, Math.max(0, (moment - appear) / duration)) : 1
}

export function pages(notes: readonly Note[], spans: readonly Span[], box: Box): Page[] {
  const [low, high] = noteRange(notes)
  const { margin, pitchSpan, rowGap, speed } = trailLayout(box)
  const left = box[0] + margin
  const right = box[2] - margin
  const starts = spans.map((span) => span[0])
  const result: Page[] = []
  let page: Page | null = null
  let x = 0
  let y = 0
  let base = 0
  let direction = 1
  const height = (midi: number) => base + pitchSpan / 2 - (Math.min(Math.max(midi, low), high) - low) / Math.max(high - low, 1) * pitchSpan
  notes.forEach((note, order) => {
    const span = spans[bisectRight(starts, note.start) - 1]
    if (page === null || page.start !== span[0]) {
      base = 0
      page = { start: span[0], segments: [], rows: [{ at: note.start, base }], marks: [], appears: [], rowStarts: [], orders: [] }
      result.push(page)
      x = left
      direction = 1
      y = height(note.midi)
    }
    const { segments, rows, marks } = page
    const target = height(note.midi)
    const side = target > y ? 1 : -1
    const last = marks.at(-1)
    if (last && target !== y) marks[marks.length - 1] = { ...last, label: [last.label[0], last.at[1] - side * MARK_GAP] }
    if (target !== y) {
      segments.push({ appear: note.start, duration: 0, line: [x, y, x, target], bend: 0 })
      y = target
    }
    marks.push({ order, midi: note.midi, at: [x, y], label: [x + direction * MARK_SHIFT, y + side * MARK_GAP] })
    const length = Math.max(MIN_STEP, (note.end - note.start) * speed)
    let following = x + direction * length
    if (following < left || following > right) {
      const edge = direction > 0 ? right : left
      const reach = (note.end - note.start) * Math.abs(edge - x) / length
      segments.push({ appear: note.start, duration: reach, line: [x, y, edge, y], bend: 0 })
      const turn = note.start + reach
      const turning = Math.min(TURN_SECONDS, Math.max(note.end - turn, 0))
      base += rowGap
      rows.push({ at: turn, base })
      const below = height(note.midi)
      segments.push({ appear: turn, duration: turning, line: [edge, y, edge, below], bend: direction * BULGE * 2 })
      const rest = Math.max(MIN_STEP, length - Math.abs(edge - x))
      x = edge
      y = below
      direction = -direction
      following = x + direction * Math.min(rest, right - left)
      segments.push({ appear: turn + turning, duration: Math.max(note.end - turn - turning, 0), line: [x, y, following, y], bend: 0 })
    } else {
      segments.push({ appear: note.start, duration: note.end - note.start, line: [x, y, following, y], bend: 0 })
    }
    x = following
  })
  for (const { segments, rows, marks, appears, rowStarts, orders } of result) {
    appears.push(...segments.map((segment) => segment.appear))
    rowStarts.push(...rows.map((row) => row.at))
    orders.push(...marks.map((mark) => mark.order))
  }
  return result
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
  readonly stars: readonly Point[]
  private readonly layout: TrailLayout
  private readonly phases: readonly number[]
  private readonly starts: number[]
  private readonly timeline: Timeline
  private readonly levels: Float64Array
  private readonly rate: number

  constructor(scene: Scene, box: Box) {
    this.box = box
    this.layout = trailLayout(box)
    this.spans = visibleSpans(scene.notes, LEAD_SECONDS, TRAIL_SECONDS)
    this.pages = pages(scene.notes, this.spans, box)
    this.starts = this.pages.map((page) => page.start)
    this.timeline = new Timeline(held(scene.notes, LINGER_SECONDS))
    this.levels = smoothed(scene, this.spans)
    this.rate = scene.levelRate
    const random = seeded(STAR_SEED)
    const uniform = (low: number, high: number) => low + (high - low) * random()
    const [left, top, right, bottom] = box
    this.stars = Array.from({ length: Math.round(STARS * (right - left) * (bottom - top) / STAR_AREA) }, () => [left + uniform(10, right - left - 10), top + uniform(30, bottom - top - 10)] as const)
    this.phases = this.stars.map(() => random())
  }

  page(moment: number): Page | null {
    const index = bisectRight(this.starts, moment) - 1
    return this.pages[index] ?? null
  }

  shown(moment: number): number {
    const following = bisectRight(this.starts, moment)
    const left = (this.starts[following] ?? Infinity) - moment
    const since = following > 1 ? moment - this.starts[following - 1] : Infinity
    return following === 0 ? 1 : Math.min(1, left / SWAP_SECONDS, since / SWAP_SECONDS)
  }

  camera(page: Page, moment: number): number {
    const rows = page.rows
    const ahead = moment + this.layout.cameraLead
    const index = Math.max(0, bisectRight(page.rowStarts, ahead) - 1)
    const at = (row: number) => Math.max(this.layout.rest, rows[row].base)
    if (index === 0) return at(0)
    return at(index - 1) + (at(index) - at(index - 1)) * ease((ahead - rows[index].at) / CAMERA_SECONDS)
  }

  screen(camera: number, [x, y]: Point): Point {
    return [x, this.box[1] + this.layout.rowY + y - camera]
  }

  head(page: Page, moment: number): Point | null {
    const index = bisectRight(page.appears, moment) - 1
    if (index < 0) return null
    const last = page.segments[index]
    return along(last.line, last.bend, progress(last, moment)).tip
  }

  private level(moment: number): number {
    return levelBetween(this.levels, this.rate, moment)
  }

  paint(context: Context, look: Look, moment: number): void {
    const [left, top, right, bottom] = this.box
    const page = this.page(moment)
    const camera = page === null ? this.layout.rest : this.camera(page, moment)
    const shown = this.shown(moment)
    this.sky(context, look, moment, { camera, shown })
    text(context, look, [left + 12, top + 16], { body: 'MELODY TRAIL', size: 11, paints: faded(LABEL, 0x30) }, moment)
    if (page === null) return
    const view: View = { page, camera, shown }
    const position = this.timeline.position(moment)
    const head = this.head(page, moment)
    const entry = position === null || head === null ? null : this.timeline.entries[position]
    context.save()
    clipTo(context, left, top + HEADER - 6, right, bottom)
    this.lines(context, look, moment, view)
    if (entry !== null && head !== null) this.now(context, look, moment, view, entry, head)
    context.restore()
    if (entry !== null) text(context, look, [right - 12, top + 16], { body: `${noteName(entry.midi)} · ${entry.order + 1} NOTES`, size: 11, paints: faded(LABEL, 0x30), anchor: 'right' }, moment)
  }

  private now(context: Context, look: Look, moment: number, view: View, entry: Held, head: Point): void {
    this.marks(context, look, moment, view, entry.order)
    this.ripple(context, look, moment, view, entry)
    const [x, y] = this.screen(view.camera, head)
    const level = this.level(moment)
    context.beginPath()
    context.arc(x, y, 4 + 7 * level, 0, Math.PI * 2)
    context.fillStyle = color(look, faded(GLOW, roundHalfEven(0xE8 - 0x70 * level)), moment)
    context.fill()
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
    const pop = 1 + POP * (1 - ease((moment - entry.start) / POP_SECONDS))
    text(context, look, [x, y + 16], { body: noteName(entry.midi), size: 13 * pop, paints: INK, anchor: 'center', bold: true }, moment)
  }

  private sky(context: Context, look: Look, moment: number, { camera, shown }: Omit<View, 'page'>): void {
    const [, top, , bottom] = this.box
    const span = bottom - top - 40
    this.stars.forEach(([x, y], index) => {
      const phase = this.phases[index]
      const shifted = top + 30 + ((((y - top - 30) - camera * STAR_DRIFT) % span) + span) % span
      const twinkle = 0.55 + 0.45 * Math.sin(moment * TWINKLE * (0.6 + phase) + phase * Math.PI * 2)
      context.beginPath()
      context.arc(x, shifted, 1, 0, Math.PI * 2)
      context.fillStyle = color(look, faded(LABEL, 0xA0), moment, undefined, twinkle * shown)
      context.fill()
    })
  }

  private visibility(y: number): number {
    return Math.min(1, Math.max(0, (y - this.box[1] - HEADER + 8) / EDGE_FADE), (this.box[3] + 4 - y) / EDGE_FADE)
  }

  private lines(context: Context, look: Look, moment: number, { page, camera, shown }: View): void {
    const { rowY, pitchSpan, rowGap } = this.layout
    const firstRow = Math.min(page.rows.length - 1, Math.max(0, Math.floor((camera - rowY - pitchSpan) / rowGap)))
    const first = bisectLeft(page.appears, page.rowStarts[firstRow])
    const last = bisectRight(page.appears, moment)
    context.lineCap = 'round'
    context.lineJoin = 'round'
    for (const [width, strength] of GLOW_LAYERS) {
      context.lineWidth = width
      for (let index = first; index < last; index++) {
        const segment = page.segments[index]
        const fade = 1 - (moment - Math.min(moment, segment.appear + segment.duration)) / GLOW_SECONDS
        if (fade <= 0) continue
        const seen = this.trace(context, segment, moment, camera)
        if (seen <= 0) continue
        context.strokeStyle = color(look, GLOW, moment, undefined, strength * fade * fade * seen * shown)
        context.stroke()
      }
    }
    context.lineWidth = LINE_WIDTH
    for (let index = first; index < last; index++) {
      const segment = page.segments[index]
      const seen = this.trace(context, segment, moment, camera)
      if (seen <= 0) continue
      const age = Math.min(1, Math.max(0, (moment - segment.appear - FADE_AFTER) / FADE_SECONDS))
      const alpha = roundHalfEven(FRESH_ALPHA + (FADED_ALPHA - FRESH_ALPHA) * age)
      context.strokeStyle = color(look, faded(UPCOMING, alpha), moment, undefined, seen * shown)
      context.stroke()
    }
  }

  private trace(context: Context, segment: Segment, moment: number, camera: number): number {
    const { line, bend } = segment
    const [x1, y1] = this.screen(camera, [line[0], line[1]])
    const [, y2] = this.screen(camera, [line[2], line[3]])
    const seen = Math.max(this.visibility(y1), this.visibility(y2))
    if (seen <= 0) return 0
    const { tip, control } = along(line, bend, progress(segment, moment))
    const [tx, ty] = this.screen(camera, tip)
    context.beginPath()
    context.moveTo(x1, y1)
    if (bend === 0) context.lineTo(tx, ty)
    else {
      const [cx, cy] = this.screen(camera, control)
      context.quadraticCurveTo(cx, cy, tx, ty)
    }
    return seen
  }

  private marks(context: Context, look: Look, moment: number, { page, camera }: View, order: number): void {
    const marks = page.marks
    const index = bisectRight(page.orders, order) - 1
    let shown = 0
    for (let back = index - 1; back >= 0 && shown < RECENT_MARKS; back--) {
      const mark = marks[back]
      if (mark.midi === marks[back + 1].midi) continue
      shown += 1
      const [x, y] = this.screen(camera, mark.label)
      const seen = this.visibility(y)
      if (seen <= 0) continue
      const transparency = RECENT_ALPHA + (shown - 1) * RECENT_ALPHA_STEP
      text(context, look, [x, y], { body: noteName(mark.midi), size: 10, paints: faded(INK, roundHalfEven(255 - (255 - transparency) * seen)), anchor: 'center' }, moment)
    }
  }

  private ripple(context: Context, look: Look, moment: number, { page, camera }: View, { order, start }: Held): void {
    const age = (moment - start) / RIPPLE_SECONDS
    if (age < 0 || age >= 1) return
    const mark = page.marks[bisectLeft(page.orders, order)]
    if (mark?.order !== order) return
    const [x, y] = this.screen(camera, mark.at)
    context.beginPath()
    context.arc(x, y, 4 + RIPPLE_GROW * ease(age), 0, Math.PI * 2)
    context.lineWidth = 1.2
    context.strokeStyle = color(look, NOW, moment, undefined, 0.7 * (1 - age))
    context.stroke()
  }
}
