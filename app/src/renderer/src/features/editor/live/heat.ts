import { clipTo, color, pill, type Context, type Look } from './look'
import { GRID, MINT, SUNG, TEAL, UPCOMING, faded, type Paints } from './palette'
import { bisectLeft, bisectRight, levelAt, noteRange, roundHalfEven, visibleSpans, type Box, type Note, type Scene, type Span } from './scene'
import type { SlotPainter } from './slot'

const PADDING = 18
const LINE_RATIO = 0.42
const WINDOW_SECONDS = 11
const BASELINE = 40
const WAVE_HEIGHT = 22
const WAVE_STEP = 6
const WAVE_WIDTH = 2.8
const HEAT_TOP = 50
const ROWS = 10
const ROW_HEIGHT = 3.6
const ROW_GAP = 1.6
const CELL_STEP = 9
const CELL_WIDTH = 7
const SHADES = 4
const LOUD = 0.75
interface Lattice { rows: number; rowStep: number; height: number; step: number; width: number }
const LATTICE: Lattice = { rows: ROWS, rowStep: ROW_HEIGHT + ROW_GAP, height: ROW_HEIGHT, step: CELL_STEP, width: CELL_WIDTH }
const DOT_LATTICE: Lattice = { rows: 9, rowStep: 6, height: 4, step: 10, width: 8 }

function cellPaints(base: Paints, opacity: number): Paints {
  return faded(base, roundHalfEven(255 * (1 - opacity)))
}

const CELLS: readonly (readonly [past: Paints, coming: Paints])[] = Array.from({ length: SHADES }, (_, shade) => [
  cellPaints(SUNG, 0.2 + 0.55 * (shade + 0.5) / SHADES),
  cellPaints(UPCOMING, 0.08 + 0.22 * (shade + 0.5) / SHADES)
] as const)

type Rect = readonly [x: number, y: number, width: number, height: number]

export class Heat implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly flow: number
  private readonly lattice: Lattice
  private readonly scene: Scene
  private readonly startX: number
  private readonly endX: number
  private readonly line: number
  private readonly lead: number
  private readonly trail: number
  private readonly low: number
  private readonly high: number
  private readonly starts: number[]
  private readonly longest: number

  constructor(scene: Scene, box: Box, dots = false) {
    this.lattice = dots ? DOT_LATTICE : LATTICE
    const [left, , right] = box
    this.box = box
    this.scene = scene
    this.startX = left + PADDING
    this.endX = right - PADDING
    this.line = this.startX + (this.endX - this.startX) * LINE_RATIO
    this.flow = (this.endX - this.startX) / WINDOW_SECONDS
    this.lead = (this.endX - this.line) / this.flow
    this.trail = (this.line - this.startX) / this.flow
    this.spans = visibleSpans(scene.notes, this.lead, this.trail)
    ;[this.low, this.high] = noteRange(scene.notes)
    this.starts = scene.notes.map((note) => note.start)
    this.longest = scene.notes.reduce((longest, note) => Math.max(longest, note.end - note.start), 0)
  }

  paint(context: Context, look: Look, moment: number): void {
    const [, top, , bottom] = this.box
    const { startX, endX, line } = this
    context.fillStyle = color(look, faded(GRID, 0xE0), moment)
    context.fillRect(startX, top + BASELINE, endX - startX, 1.1)
    context.fillStyle = color(look, faded(SUNG, 0x50), moment)
    for (let index = 0; index < 3; index++) {
      context.beginPath()
      pill(context, startX + index * 11, top + 9, 6, 6)
      context.fill()
    }
    context.fillStyle = color(look, faded(GRID, 0xD0), moment)
    ;[46, 38, 42].forEach((width, index) => context.fillRect(endX - 150 + index * 52, top + 11, width, 2.6))
    for (const [from, to, upcoming] of [[line, endX, true], [startX, line, false]] as const) {
      context.save()
      clipTo(context, from, top, to, bottom)
      this.wave(context, look, moment, upcoming)
      this.cells(context, look, moment, upcoming)
      context.restore()
    }
    context.fillStyle = color(look, SUNG, moment)
    context.fillRect(line - 1.1, top + 8, 2.2, bottom - top - 16)
  }

  private x(at: number, moment: number): number {
    return this.line + (at - moment) * this.flow
  }

  private window(moment: number, upcoming: boolean): readonly [number, number] {
    return upcoming ? [moment, moment + this.lead] : [moment - this.trail, moment]
  }

  private waveRects(moment: number, upcoming: boolean): Rect[] {
    const step = WAVE_STEP / this.flow
    const [begin, finish] = this.window(moment, upcoming)
    const floor = this.box[1] + BASELINE
    const rects: Rect[] = []
    for (let index = Math.max(0, Math.floor((begin - step) / step)); index <= Math.ceil(finish / step); index++) {
      const at = index * step
      const height = Math.max(1, levelAt(this.scene, at) * WAVE_HEIGHT)
      rects.push([this.x(at, moment), floor - height, WAVE_WIDTH, height])
    }
    return rects
  }

  private wave(context: Context, look: Look, moment: number, upcoming: boolean): void {
    context.beginPath()
    for (const rect of this.waveRects(moment, upcoming)) context.rect(...rect)
    context.fillStyle = color(look, upcoming ? faded(TEAL, 0xB8) : faded(MINT, 0x40), moment)
    context.fill()
  }

  private cellRects(moment: number, upcoming: boolean): Rect[][] {
    const [begin, finish] = this.window(moment, upcoming)
    const groups: Rect[][] = Array.from({ length: SHADES }, () => [])
    const { rows, rowStep, height, width: cell } = this.lattice
    const step = this.lattice.step / this.flow
    const top = this.box[1] + HEAT_TOP
    const first = bisectLeft(this.starts, begin - this.longest)
    const last = bisectRight(this.starts, finish)
    const notes: readonly Note[] = this.scene.notes.slice(first, last)
    for (const note of notes) {
      if (note.end <= begin) continue
      const clamped = Math.min(Math.max(note.midi, this.low), this.high)
      const row = roundHalfEven((this.high - clamped) / Math.max(this.high - this.low, 1) * (rows - 1))
      const count = Math.ceil((note.end - note.start) / step)
      for (let index = 0; index < count; index++) {
        const at = note.start + index * step
        if (at + step < begin || at > finish) continue
        const heat = levelAt(this.scene, at)
        const shade = Math.min(SHADES - 1, Math.trunc(heat * SHADES))
        const x = this.x(at, moment)
        const width = Math.min(cell, (note.end - at) * this.flow)
        groups[shade].push([x, top + row * rowStep, width, height])
        if (heat > LOUD) {
          const neighbour = row > Math.floor(rows / 2) ? row - 1 : row + 1
          groups[0].push([x + 2, top + neighbour * rowStep, Math.min(4, width), height])
        }
      }
    }
    return groups
  }

  private cells(context: Context, look: Look, moment: number, upcoming: boolean): void {
    this.cellRects(moment, upcoming).forEach((rects, shade) => {
      if (rects.length === 0) return
      context.beginPath()
      for (const rect of rects) context.rect(...rect)
      const [past, coming] = CELLS[shade]
      context.fillStyle = color(look, upcoming ? coming : past, moment)
      context.fill()
    })
  }
}
