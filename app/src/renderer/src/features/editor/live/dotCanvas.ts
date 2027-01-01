import { areaSpot, lineTone } from './craft/ditherScreen'
import { dotFont } from './dotFont'
import type { Context } from './look'
import type { Box } from './scene'

export const CELL = 2
const NUDGE = 1e-6
const CURVE_STEPS = 12
const ARC_STEPS = 8
const FULL_TURN = Math.PI * 2 - 1e-6
const MIN_PILL_CELLS = 3
const GLOW_STRENGTH = 0.5

type Point = readonly [x: number, y: number]
type Cells = readonly [left: number, top: number, right: number, bottom: number]
type Shape =
  | { kind: 'path'; points: Point[] }
  | { kind: 'disc'; x: number; y: number; radius: number }
  | { kind: 'rect'; x: number; y: number; width: number; height: number; round: boolean }
type Paint = readonly [red: number, green: number, blue: number, alpha: number]
interface Saved { clip: Cells; dx: number; dy: number }

const near = (value: number) => Math.floor(value / CELL + 0.5 + NUDGE)
const under = (value: number) => Math.floor(value / CELL + NUDGE)

function channels(style: string): Paint {
  if (style === 'transparent') return [0, 0, 0, 0]
  const [red = 0, green = 0, blue = 0, alpha = 1] = style.startsWith('rgba') ? style.slice(5, -1).split(',').map(Number) : []
  return [red, green, blue, alpha]
}

const slight = (width: number, height: number): boolean => Math.min(width, height) < CELL * 1.5 || Math.max(width, height) <= CELL * 4.5

type Kind = 'area' | 'line' | 'glow' | 'letter'

export class DotCanvas implements Context {
  readonly width: number
  readonly height: number
  readonly pixels: Uint8ClampedArray<ArrayBuffer>
  fillStyle = '#000'
  strokeStyle = '#000'
  lineWidth = 1
  lineCap: CanvasLineCap = 'butt'
  lineJoin: CanvasLineJoin = 'miter'
  font = '10px monospace'
  textBaseline: CanvasTextBaseline = 'alphabetic'
  shadowColor = 'transparent'
  shadowBlur = 0
  shadowOffsetX = 0
  screened = false
  private shapes: Shape[] = []
  private path: Point[] | null = null
  private readonly whole: Cells
  private clipped: Cells
  private dx: number
  private dy: number
  private readonly saved: Saved[] = []
  private readonly stamps: Uint32Array
  private stamp = 1
  private readonly marked: number[] = []

  constructor(private readonly box: Box) {
    this.width = Math.ceil((box[2] - box[0]) / CELL)
    this.height = Math.ceil((box[3] - box[1]) / CELL)
    this.pixels = new Uint8ClampedArray(this.width * this.height * 4)
    this.stamps = new Uint32Array(this.width * this.height)
    this.whole = [0, 0, this.width, this.height]
    this.clipped = this.whole
    this.dx = -box[0]
    this.dy = -box[1]
  }

  clear(): void {
    this.pixels.fill(0)
    this.clipped = this.whole
    this.dx = -this.box[0]
    this.dy = -this.box[1]
    this.saved.length = 0
  }

  save(): void { this.saved.push({ clip: this.clipped, dx: this.dx, dy: this.dy }) }

  restore(): void {
    const last = this.saved.pop()
    if (last) { this.clipped = last.clip; this.dx = last.dx; this.dy = last.dy }
  }

  translate(x: number, y: number): void { this.dx += x; this.dy += y }

  getTransform(): DOMMatrix { return { a: 1 } as DOMMatrix }

  beginPath(): void { this.shapes = []; this.path = null }

  moveTo(x: number, y: number): void {
    this.path = [[x + this.dx, y + this.dy]]
    this.shapes.push({ kind: 'path', points: this.path })
  }

  lineTo(x: number, y: number): void {
    if (this.path) this.path.push([x + this.dx, y + this.dy])
    else this.moveTo(x, y)
  }

  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void {
    const from = this.path?.at(-1) ?? [cx + this.dx, cy + this.dy]
    const [x0, y0] = [from[0] - this.dx, from[1] - this.dy]
    for (let step = 1; step <= CURVE_STEPS; step++) {
      const at = step / CURVE_STEPS
      const rest = 1 - at
      this.lineTo(rest * rest * x0 + 2 * rest * at * cx + at * at * x, rest * rest * y0 + 2 * rest * at * cy + at * at * y)
    }
  }

  arc(x: number, y: number, radius: number, start: number, end: number): void {
    if (Math.abs(end - start) >= FULL_TURN) { this.shapes.push({ kind: 'disc', x: x + this.dx, y: y + this.dy, radius }); return }
    for (let step = 0; step <= ARC_STEPS; step++) {
      const angle = start + (end - start) * step / ARC_STEPS
      this.lineTo(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius)
    }
  }

  rect(x: number, y: number, width: number, height: number): void {
    this.shapes.push({ kind: 'rect', x: x + this.dx, y: y + this.dy, width, height, round: false })
  }

  roundRect(x: number, y: number, width: number, height: number): void {
    this.shapes.push({ kind: 'rect', x: x + this.dx, y: y + this.dy, width, height, round: true })
  }

  clip(): void {
    const [shape] = this.shapes
    if (shape?.kind !== 'rect') return
    const [left, top, right, bottom] = this.clipped
    this.clipped = [
      Math.max(left, near(shape.x)), Math.max(top, near(shape.y)),
      Math.min(right, near(shape.x + shape.width)), Math.min(bottom, near(shape.y + shape.height))
    ]
  }

  fillRect(x: number, y: number, width: number, height: number): void {
    this.markRect(x + this.dx, y + this.dy, width, height, false)
    this.commit(this.fillStyle, 1, slight(width, height) ? 'line' : 'area')
  }

  strokeRect(x: number, y: number, width: number, height: number): void {
    const half = this.lineWidth / 2
    const [left, top] = [near(x + this.dx - half), near(y + this.dy - half)]
    const [right, bottom] = [near(x + this.dx + width + half) - 1, near(y + this.dy + height + half) - 1]
    for (let column = left; column <= right; column++) { this.mark(column, top); this.mark(column, bottom) }
    for (let row = top; row <= bottom; row++) { this.mark(left, row); this.mark(right, row) }
    this.commit(this.strokeStyle, 1, 'line')
  }

  fill(): void {
    const glowing = this.shadowColor !== 'transparent'
    const shift = glowing ? this.shadowOffsetX : 0
    for (const shape of this.shapes) {
      if (shape.kind === 'rect') this.markRect(shape.x + shift, shape.y, shape.width, shape.height, shape.round)
      else if (shape.kind === 'disc') this.markDisc(shape.x + shift, shape.y, shape.radius)
      else this.markArea(shape.points)
    }
    if (glowing) this.commit(this.shadowColor, GLOW_STRENGTH, 'glow')
    else this.commit(this.fillStyle, 1, this.shapes.every((shape) => shape.kind === 'rect' && slight(shape.width, shape.height)) ? 'line' : 'area')
  }

  stroke(): void {
    const thick = Math.max(1, near(this.lineWidth))
    for (const shape of this.shapes) {
      if (shape.kind === 'disc') {
        if (shape.radius >= CELL / 2) this.markDisc(shape.x, shape.y, shape.radius + this.lineWidth / 2, thick)
      } else if (shape.kind === 'path') {
        for (let index = 1; index < shape.points.length; index++) this.markLine(shape.points[index - 1], shape.points[index], thick)
      }
    }
    this.commit(this.strokeStyle, 1, 'line')
  }

  measureText(body: string): TextMetrics {
    const font = dotFont(this.font)
    const cells = Array.from(body).reduce((sum, letter) => sum + font.glyph(letter)[0].length + 1, 0)
    return { width: Math.max(0, cells - 1) * CELL, fontBoundingBoxAscent: font.height * CELL, fontBoundingBoxDescent: 0 } as TextMetrics
  }

  strokeText(body: string, x: number, y: number): void {
    this.letters(body, x, y, (column, row) => {
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) this.mark(column + i, row + j)
    })
    this.commit(this.strokeStyle)
  }

  fillText(body: string, x: number, y: number): void {
    this.letters(body, x, y, (column, row) => this.mark(column, row))
    this.commit(this.fillStyle)
  }

  private letters(body: string, x: number, y: number, put: (column: number, row: number) => void): void {
    const font = dotFont(this.font)
    let left = near(x + this.dx)
    const top = near(y + this.dy) - font.height
    for (const letter of body) {
      const rows = font.glyph(letter)
      rows.forEach((row, j) => { for (let i = 0; i < row.length; i++) if (row[i] === '#') put(left + i, top + j) })
      left += rows[0].length + 1
    }
  }

  private mark(x: number, y: number): void {
    const [left, top, right, bottom] = this.clipped
    if (x < left || x >= right || y < top || y >= bottom) return
    const index = y * this.width + x
    if (this.stamps[index] === this.stamp) return
    this.stamps[index] = this.stamp
    this.marked.push(index)
  }

  private markRect(x: number, y: number, width: number, height: number, round: boolean): void {
    const [left, top, right, bottom] = this.clipped
    const x0 = near(x)
    const y0 = near(y)
    const x1 = x0 + Math.max(1, near(width))
    const y1 = y0 + Math.max(round ? MIN_PILL_CELLS : 1, near(height))
    const cut = round && x1 - x0 >= 3
    for (let row = Math.max(top, y0); row < Math.min(bottom, y1); row++) {
      const edge = cut && (row === y0 || row === y1 - 1) ? 1 : 0
      for (let column = Math.max(left, x0 + edge); column < Math.min(right, x1 - edge); column++) this.mark(column, row)
    }
  }

  private markDisc(x: number, y: number, radius: number, ring = 0): void {
    const size = Math.max(1, near(2 * radius))
    const left = near(x - size * CELL / 2)
    const top = near(y - size * CELL / 2)
    const middle = (size - 1) / 2
    const outer = size / 2 - 0.1
    const inner = ring > 0 ? outer - ring : -1
    for (let row = 0; row < size; row++) {
      for (let column = 0; column < size; column++) {
        const distance = Math.hypot(column - middle, row - middle)
        if (distance <= outer && distance > inner) this.mark(left + column, top + row)
      }
    }
  }

  private markLine(from: Point, to: Point, thick: number): void {
    let [x, y] = [under(from[0]), under(from[1])]
    const [endX, endY] = [under(to[0]), under(to[1])]
    const half = thick >> 1
    const dx = Math.abs(endX - x)
    const dy = -Math.abs(endY - y)
    const stepX = x < endX ? 1 : -1
    const stepY = y < endY ? 1 : -1
    let error = dx + dy
    for (let left = Math.max(dx, -dy); left >= 0; left--) {
      for (let j = 0; j < thick; j++) for (let i = 0; i < thick; i++) this.mark(x + i - half, y + j - half)
      const twice = 2 * error
      if (twice >= dy) { error += dy; x += stepX }
      if (twice <= dx) { error += dx; y += stepY }
    }
  }

  private markArea(points: readonly Point[]): void {
    const cells = points.map(([x, y]) => [x / CELL, y / CELL] as const)
    const [clipLeft, clipTop, clipRight, clipBottom] = this.clipped
    const top = Math.max(clipTop, Math.floor(Math.min(...cells.map(([, y]) => y))))
    const bottom = Math.min(clipBottom, Math.ceil(Math.max(...cells.map(([, y]) => y))))
    for (let row = top; row < bottom; row++) {
      const crossings: number[] = []
      const middle = row + 0.5
      cells.forEach(([x1, y1], index) => {
        const [x2, y2] = cells[(index + 1) % cells.length]
        if ((y1 > middle) !== (y2 > middle)) crossings.push(x1 + (x2 - x1) * (middle - y1) / (y2 - y1))
      })
      crossings.sort((a, b) => a - b)
      for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
        for (let column = Math.max(clipLeft, Math.ceil(crossings[pair] - 0.5)); column < Math.min(clipRight, crossings[pair + 1] - 0.5); column++) this.mark(column, row)
      }
    }
  }

  private commit(style: string, strength = 1, kind: Kind = 'letter'): void {
    const [red, green, blue, opacity] = channels(style)
    const { pixels, marked, width, screened } = this
    if (screened && (kind === 'area' || kind === 'glow')) {
      if (kind === 'area') for (const cell of marked) {
        const column = cell % width
        if (areaSpot(column, (cell - column) / width, opacity)) pixels.set([red, green, blue, 255], cell * 4)
      }
      marked.length = 0
      this.stamp += 1
      return
    }
    const alpha = screened && kind !== 'letter' ? lineTone(opacity) : opacity * strength
    if (alpha > 0) {
      for (const cell of marked) {
        const at = cell * 4
        const behind = pixels[at + 3] / 255 * (1 - alpha)
        const total = alpha + behind
        pixels[at] = (red * alpha + pixels[at] * behind) / total
        pixels[at + 1] = (green * alpha + pixels[at + 1] * behind) / total
        pixels[at + 2] = (blue * alpha + pixels[at + 2] * behind) / total
        pixels[at + 3] = total * 255
      }
    }
    marked.length = 0
    this.stamp += 1
  }
}
