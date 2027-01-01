import type { Canvas, Colors } from '../art/stage'
import { Fade, type Native, type Style } from './craftCanvas'
import { DitherScreen } from './ditherScreen'
import { parse } from './ink'

const THIN = 2.5
const FAINT = 0.35
const LEAST_WIDTH = 1
const MOST_KNOWN = 4096
const SMALL_LETTERS = 11
const PICTURE_GAIN = 1.25
const SHEER = 0.075
const DUST = 0.75
const HOLLOW = 0.5
const FIRM = 0.9
const FLAT = 0.01
const FULL_TURN = Math.PI * 2 - 1e-6
const SURFACE_FAILED = '점무늬 그림판을 만들지 못했습니다.'

type Bounds = readonly [left: number, top: number, right: number, bottom: number]
const least = ([left, top, right, bottom]: Bounds): number => Math.min(right - left, bottom - top)

interface Inks { fillStyle: Style; strokeStyle: Style; lineWidth: number; lineCap: CanvasLineCap; lineJoin: CanvasLineJoin; font: string; textAlign: CanvasTextAlign; textBaseline: CanvasTextBaseline; globalAlpha: number; globalCompositeOperation: GlobalCompositeOperation; upright: boolean }

const FADED = { strength: 0.5, solid: '' }

interface Tint { strength: number; solid: string }
interface Layer { g: Native; used: boolean }
export interface ScreenInks { colors: Colors; paper: boolean }

const heapingOn = ({ paper }: ScreenInks): GlobalCompositeOperation => paper ? 'darken' : 'lighten'

function sheet(width: number, height: number): Native {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error(SURFACE_FAILED)
  return context
}

export class DitherCanvas implements Canvas {
  fillStyle: Style = '#000'
  strokeStyle: Style = '#000'
  lineWidth = 1
  lineCap: CanvasLineCap = 'butt'
  lineJoin: CanvasLineJoin = 'miter'
  font = '10px monospace'
  textAlign: CanvasTextAlign = 'start'
  textBaseline: CanvasTextBaseline = 'alphabetic'
  globalAlpha = 1
  globalCompositeOperation: GlobalCompositeOperation = 'source-over'
  imageSmoothingQuality: ImageSmoothingQuality = 'low'
  private readonly areas: Native
  private readonly faint: Layer
  private readonly firm: Layer
  private readonly layers: readonly Layer[]
  private screen: DitherScreen
  private heaping: GlobalCompositeOperation
  private readonly held: Inks[] = []
  private readonly letters: ((target: Native) => void)[] = []
  private path = new Path2D()
  private bounds: Bounds = [Infinity, Infinity, -Infinity, -Infinity]
  private readonly known = new Map<string, Tint>()
  private coarse = false
  private upright = true
  private pictured = false

  constructor(private readonly target: Native, private readonly width: number, private readonly height: number, inks: ScreenInks) {
    this.areas = sheet(width, height)
    this.faint = { g: sheet(width, height), used: false }
    this.firm = { g: sheet(width, height), used: false }
    this.layers = [this.faint, this.firm]
    this.screen = new DitherScreen(inks.colors)
    this.heaping = heapingOn(inks)
  }

  recolor(inks: ScreenInks): void {
    this.screen = new DitherScreen(inks.colors)
    this.heaping = heapingOn(inks)
    this.known.clear()
  }

  private each(change: (g: Native) => void): void { change(this.areas); change(this.faint.g); change(this.firm.g) }

  save(): void {
    const { fillStyle, strokeStyle, lineWidth, lineCap, lineJoin, font, textAlign, textBaseline, globalAlpha, globalCompositeOperation, upright } = this
    this.held.push({ fillStyle, strokeStyle, lineWidth, lineCap, lineJoin, font, textAlign, textBaseline, globalAlpha, globalCompositeOperation, upright })
    this.each((g) => { g.save() })
  }

  restore(): void {
    Object.assign(this, this.held.pop())
    this.each((g) => { g.restore() })
  }

  translate(x: number, y: number): void { this.each((g) => { g.translate(x, y) }) }
  rotate(angle: number): void { this.upright = false; this.each((g) => { g.rotate(angle) }) }
  scale(x: number, y: number): void { this.each((g) => { g.scale(x, y) }) }
  clip(): void { this.each((g) => { g.clip(this.path) }) }

  beginPath(): void { this.path = new Path2D(); this.bounds = [Infinity, Infinity, -Infinity, -Infinity]; this.coarse = false }
  closePath(): void { this.path.closePath() }

  private reach(x: number, y: number, across = 0, down = across): void {
    const [left, top, right, bottom] = this.bounds
    this.bounds = [Math.min(left, x - across), Math.min(top, y - down), Math.max(right, x + across), Math.max(bottom, y + down)]
  }

  moveTo(x: number, y: number): void { this.path.moveTo(x, y); this.reach(x, y) }
  lineTo(x: number, y: number): void { this.path.lineTo(x, y); this.reach(x, y); this.coarse = true }
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void { this.path.quadraticCurveTo(cx, cy, x, y); this.reach(x, y); this.coarse = true }

  arc(x: number, y: number, radius: number, start: number, end: number, counterclockwise = false): void {
    this.path.arc(x, y, radius, start, end, counterclockwise)
    if (radius * 2 >= THIN) this.coarse = true
    if (Math.abs(end - start) >= FULL_TURN) this.reach(x, y, radius)
    else this.reach(x, y, Math.max(radius, THIN))
  }

  ellipse(...oval: Parameters<Native['ellipse']>): void {
    const [x, y, across, down] = oval
    this.path.ellipse(...oval)
    this.reach(x, y, across, down)
    this.coarse = true
  }

  private on(layer: Native, way: GlobalCompositeOperation): Native {
    layer.globalAlpha = this.globalAlpha
    layer.globalCompositeOperation = way
    return layer
  }

  private drawn(layer: Native, style: Style): string | CanvasGradient | CanvasPattern { return style instanceof Fade ? style.native(layer) : style }

  private read(color: string): Tint {
    const key = this.globalAlpha === 1 ? color : `${color}${this.globalAlpha}`
    const known = this.known.get(key)
    if (known) return known
    if (this.known.size >= MOST_KNOWN) this.known.clear()
    const [rgb, alpha] = parse(color)
    const strength = alpha * this.globalAlpha
    const tint = { strength, solid: this.screen.solid(rgb, strength) }
    this.known.set(key, tint)
    return tint
  }

  private ink(style: Style, layer: Layer): Native {
    const { g: lines } = layer
    const color = typeof style === 'string' ? this.read(style).solid : style instanceof Fade ? style.native(lines, (stop) => this.read(stop).solid) : style
    layer.used = true
    lines.globalAlpha = 1
    lines.globalCompositeOperation = color === this.screen.ground ? 'source-over' : this.heaping
    lines.fillStyle = color
    lines.strokeStyle = color
    return lines
  }

  private rub(wipe: (lines: Native) => void): void {
    for (const { g, used } of this.layers) if (used) wipe(this.on(g, 'destination-out'))
  }

  private area(path: Path2D, covered: boolean): void {
    const areas = this.on(this.areas, this.globalCompositeOperation)
    areas.fillStyle = this.drawn(areas, this.fillStyle)
    areas.fill(path)
    if (covered || this.globalCompositeOperation !== 'source-over') return
    this.rub((lines) => {
      lines.fillStyle = this.drawn(lines, this.fillStyle)
      lines.fill(path)
    })
  }

  private paint(path: Path2D, bounds: Bounds, boxed = false): void {
    const { fillStyle } = this
    const size = least(bounds)
    const thin = typeof fillStyle === 'string' && size < THIN && size >= DUST && this.read(fillStyle).strength >= FAINT
    this.area(path, size < THIN || (!boxed && !this.coarse))
    if (!thin) return
    const lines = this.ink(fillStyle, this.faint)
    if (boxed && this.upright) {
      const [left, top, right, bottom] = bounds
      const [x, y] = [Math.round(left), Math.round(top)]
      lines.fillRect(x, y, Math.max(1, Math.round(right) - x), Math.max(1, Math.round(bottom) - y))
      return
    }
    lines.fill(path)
    if (size >= LEAST_WIDTH) return
    lines.lineWidth = LEAST_WIDTH - size
    lines.stroke(path)
  }

  fill(): void { this.paint(this.path, this.bounds) }

  stroke(): void { this.trace(this.path, this.bounds) }

  private pen(layer: Native, width: number): Native {
    layer.lineWidth = width
    layer.lineCap = this.lineCap
    layer.lineJoin = this.lineJoin
    return layer
  }

  private trace(path: Path2D, [left, top, right, bottom]: Bounds): void {
    const { strokeStyle, lineWidth } = this
    const { strength, solid } = typeof strokeStyle === 'string' ? this.read(strokeStyle) : FADED
    const firm = strength >= FIRM
    if (!firm) {
      const areas = this.on(this.areas, this.globalCompositeOperation)
      areas.strokeStyle = this.drawn(areas, strokeStyle)
      this.pen(areas, lineWidth).stroke(path)
      if (strength < (solid === this.screen.ground ? HOLLOW : SHEER)) return
    }
    const lines = this.pen(this.ink(strokeStyle, firm ? this.firm : this.faint), Math.max(LEAST_WIDTH, lineWidth))
    const [across, down] = [right - left < FLAT, bottom - top < FLAT]
    if (!this.upright || across === down || lineWidth > LEAST_WIDTH) { lines.stroke(path); return }
    lines.save()
    lines.translate(across ? Math.floor(left) + 0.5 - left : 0, down ? Math.floor(top) + 0.5 - top : 0)
    lines.stroke(path)
    lines.restore()
  }

  private box(x: number, y: number, width: number, height: number): Path2D {
    const path = new Path2D()
    path.rect(x, y, width, height)
    return path
  }

  fillRect(x: number, y: number, width: number, height: number): void { this.paint(this.box(x, y, width, height), [x, y, x + width, y + height], true) }
  strokeRect(x: number, y: number, width: number, height: number): void { this.trace(this.box(x, y, width, height), [x, y, x + width, y + height]) }

  measureText(body: string): TextMetrics { this.areas.font = this.font; return this.areas.measureText(body) }

  fillText(body: string, x: number, y: number): void {
    const { font, textAlign, textBaseline, fillStyle } = this
    const write = (layer: Native) => { Object.assign(layer, { font, textAlign, textBaseline }); layer.fillText(body, x, y) }
    if (typeof fillStyle !== 'string' || Number.parseFloat(font.slice(font.indexOf(' ') + 1)) >= SMALL_LETTERS) { write(this.ink(fillStyle, this.firm)); return }
    const [color, moved] = [this.read(fillStyle).solid, this.areas.getTransform()]
    this.letters.push((target) => {
      target.save()
      target.transform(moved.a, moved.b, moved.c, moved.d, moved.e, moved.f)
      target.fillStyle = color
      write(target)
      target.restore()
    })
  }

  drawImage(image: CanvasImageSource, x: number, y: number, width: number, height: number): void {
    const areas = this.on(this.areas, this.globalCompositeOperation)
    areas.imageSmoothingQuality = this.imageSmoothingQuality
    areas.drawImage(image, x, y, width, height)
    this.pictured = true
    this.rub((lines) => { lines.drawImage(image, x, y, width, height) })
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient { return new Fade([x0, y0, x1, y1]) }
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): CanvasGradient { return new Fade([x0, y0, r0, x1, y1, r1]) }
  getImageData(x: number, y: number, width: number, height: number): ImageData { return this.areas.getImageData(x, y, width, height) }
  putImageData(image: ImageData, x: number, y: number): void { this.areas.putImageData(image, x, y) }

  finish(): void {
    const { areas, faint, firm, width, height, target, letters } = this
    const dots = areas.getImageData(0, 0, width, height)
    const marks = ({ g, used }: Layer) => used ? g.getImageData(0, 0, width, height).data : null
    this.screen.print(dots, { faint: marks(faint), firm: marks(firm) }, this.pictured ? PICTURE_GAIN : 1)
    areas.putImageData(dots, 0, 0)
    target.save()
    target.imageSmoothingEnabled = false
    target.clearRect(0, 0, target.canvas.width, target.canvas.height)
    target.scale(target.canvas.width / width, target.canvas.height / height)
    target.drawImage(areas.canvas, 0, 0)
    for (const write of letters.splice(0)) write(target)
    target.restore()
    areas.clearRect(0, 0, width, height)
    for (const layer of this.layers) if (layer.used) { layer.g.clearRect(0, 0, width, height); layer.used = false }
    this.pictured = false
  }
}
