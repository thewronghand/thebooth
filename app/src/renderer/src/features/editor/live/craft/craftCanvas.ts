import { css, type Ink, type InkReader } from './ink'
import type { Grid } from './tiles'

export type Native = OffscreenCanvasRenderingContext2D
export type Style = string | CanvasGradient | CanvasPattern

export interface Part { kind: 'rect' | 'disc'; x: number; y: number; width: number; height: number; round: boolean }
export interface Shape { path: Path2D; parts: readonly Part[]; loose: boolean; left: number; top: number; right: number; bottom: number }
export interface Bench { g: Native; grid: Grid; width: number; height: number; inks: InkReader; tinted: boolean }

export interface Brush {
  fill(bench: Bench, shape: Shape, ink: Ink): void
  stroke(bench: Bench, shape: Shape, ink: Ink, width: number): void
  wash(bench: Bench, shape: Shape, fade: Fade): void
  seam?(bench: Bench, shape: Shape, ink: Ink): string
  letter(bench: Bench, ink: Ink): string
  develop?(bench: Bench, image: ImageData): void
}

export interface Stop { at: number; color: string }
export type FadeLine = readonly [x0: number, y0: number, x1: number, y1: number]
export type FadeRing = readonly [x0: number, y0: number, r0: number, x1: number, y1: number, r1: number]

export class Fade implements CanvasGradient {
  constructor(readonly along: FadeLine | FadeRing, readonly stops: Stop[] = []) {}

  moved(by: DOMMatrix): Fade {
    const { along, stops } = this
    const put = (x: number, y: number): [number, number] => [by.a * x + by.c * y + by.e, by.b * x + by.d * y + by.f]
    const size = Math.hypot(by.a, by.b)
    return new Fade(along.length === 4
      ? [...put(along[0], along[1]), ...put(along[2], along[3])]
      : [...put(along[0], along[1]), along[2] * size, ...put(along[3], along[4]), along[5] * size], stops)
  }

  addColorStop(at: number, color: string): void { this.stops.push({ at, color }) }

  native(g: Native, recolor: (color: string) => string = (color) => color): CanvasGradient {
    const { along } = this
    const gradient = along.length === 4 ? g.createLinearGradient(...along) : g.createRadialGradient(...along)
    for (const { at, color } of this.stops) gradient.addColorStop(at, recolor(color))
    return gradient
  }
}

const FULL_TURN = Math.PI * 2 - 1e-6
const COVERING = 0.995
interface Held { fillStyle: Style; strokeStyle: Style; lineWidth: number; moved: DOMMatrix }

export class CraftCanvas {
  fillStyle: Style = '#000'
  strokeStyle: Style = '#000'
  lineWidth = 1
  shadowColor = 'transparent'
  shadowBlur = 0
  shadowOffsetX = 0
  globalCompositeOperation: GlobalCompositeOperation = 'source-over'
  private path = new Path2D()
  private parts: Part[] = []
  private loose = false
  private bounds: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]
  private moved = new DOMMatrix()
  private readonly held: Held[] = []
  private readonly g: Native

  constructor(readonly bench: Bench, private readonly brush: Brush) { this.g = bench.g }

  get lineCap(): CanvasLineCap { return this.g.lineCap }
  set lineCap(value) { this.g.lineCap = value }
  get lineJoin(): CanvasLineJoin { return this.g.lineJoin }
  set lineJoin(value) { this.g.lineJoin = value }
  get font(): string { return this.g.font }
  set font(value) { this.g.font = value }
  get textAlign(): CanvasTextAlign { return this.g.textAlign }
  set textAlign(value) { this.g.textAlign = value }
  get textBaseline(): CanvasTextBaseline { return this.g.textBaseline }
  set textBaseline(value) { this.g.textBaseline = value }
  get globalAlpha(): number { return this.g.globalAlpha }
  set globalAlpha(value) { this.g.globalAlpha = value }
  get imageSmoothingQuality(): ImageSmoothingQuality { return this.g.imageSmoothingQuality }
  set imageSmoothingQuality(value) { this.g.imageSmoothingQuality = value }

  save(): void { this.held.push({ fillStyle: this.fillStyle, strokeStyle: this.strokeStyle, lineWidth: this.lineWidth, moved: this.moved }); this.g.save() }

  restore(): void {
    const last = this.held.pop()
    if (last) Object.assign(this, last)
    this.g.restore()
  }

  translate(x: number, y: number): void { this.g.translate(x, y); this.moved = this.moved.translate(x, y) }
  rotate(angle: number): void { this.g.rotate(angle); this.moved = this.moved.rotate(angle * 180 / Math.PI) }
  scale(x: number, y: number): void { this.g.scale(x, y); this.moved = this.moved.scale(x, y) }
  getTransform(): DOMMatrix { return this.g.getTransform() }
  measureText(body: string): TextMetrics { return this.g.measureText(body) }

  beginPath(): void {
    this.path = new Path2D()
    this.parts = []
    this.loose = false
    this.bounds = [Infinity, Infinity, -Infinity, -Infinity]
  }

  closePath(): void { this.path.closePath() }

  private reach(x: number, y: number): void {
    const { bounds } = this
    if (x < bounds[0]) bounds[0] = x
    if (y < bounds[1]) bounds[1] = y
    if (x > bounds[2]) bounds[2] = x
    if (y > bounds[3]) bounds[3] = y
  }

  private part(kind: Part['kind'], [x, y, width, height]: readonly [number, number, number, number], round = false): void {
    this.parts.push({ kind, x, y, width, height, round })
    this.reach(x, y)
    this.reach(x + width, y + height)
  }

  moveTo(x: number, y: number): void { this.path.moveTo(x, y); this.reach(x, y) }
  lineTo(x: number, y: number): void { this.path.lineTo(x, y); this.reach(x, y); this.loose = true }

  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void {
    this.path.quadraticCurveTo(cx, cy, x, y)
    this.reach(x, y)
    this.loose = true
  }

  arc(x: number, y: number, radius: number, start: number, end: number, counterclockwise = false): void {
    this.path.arc(x, y, radius, start, end, counterclockwise)
    if (Math.abs(end - start) >= FULL_TURN) { this.part('disc', [x - radius, y - radius, radius * 2, radius * 2]); return }
    this.reach(x - radius, y - radius)
    this.reach(x + radius, y + radius)
    this.loose = true
  }

  ellipse(...oval: Parameters<Native['ellipse']>): void {
    const [x, y, rx, ry] = oval
    this.path.ellipse(...oval)
    this.reach(x - rx, y - ry)
    this.reach(x + rx, y + ry)
    this.loose = true
  }

  rect(x: number, y: number, width: number, height: number): void {
    this.path.rect(x, y, width, height)
    this.part('rect', [x, y, width, height])
  }

  roundRect(x: number, y: number, width: number, height: number, radius: number): void {
    this.path.roundRect(x, y, width, height, radius)
    this.part('rect', [x, y, width, height], true)
  }

  clip(): void { this.g.clip(this.path) }

  private get shape(): Shape {
    const [left, top, right, bottom] = this.bounds
    return { path: this.path, parts: this.parts, loose: this.loose, left, top, right, bottom }
  }

  private pinned(shape: Shape, draw: (shape: Shape, by: DOMMatrix) => void): void {
    const { g, moved } = this
    if (moved.isIdentity) { draw(shape, moved); return }
    const path = new Path2D()
    path.addPath(shape.path, moved)
    const corners = [[shape.left, shape.top], [shape.right, shape.top], [shape.left, shape.bottom], [shape.right, shape.bottom]].map(([x, y]) => [moved.a * x + moved.c * y + moved.e, moved.b * x + moved.d * y + moved.f])
    const [across, down] = [corners.map(([x]) => x), corners.map(([, y]) => y)]
    const turned = moved.b !== 0 || moved.a !== moved.d
    const size = moved.a
    const parts = turned ? [] : shape.parts.map((part) => ({ ...part, x: part.x * size + moved.e, y: part.y * size + moved.f, width: part.width * size, height: part.height * size }))
    g.save()
    const back = moved.inverse()
    g.transform(back.a, back.b, back.c, back.d, back.e, back.f)
    draw({ path, parts, loose: turned || shape.loose, left: Math.min(...across), top: Math.min(...down), right: Math.max(...across), bottom: Math.max(...down) }, moved)
    g.restore()
  }

  private paint(style: Style, local: Shape): void { this.pinned(local, (shape, by) => { this.lay(style, shape, by) }) }

  private lay(style: Style, shape: Shape, by: DOMMatrix): void {
    if (style instanceof Fade) { this.brush.wash(this.bench, shape, style.moved(by)); return }
    if (typeof style !== 'string') return
    const ink = this.bench.inks.read(style)
    if (ink.alpha <= 0) return
    if (ink.role === 'ground') { this.plain(shape, style); return }
    if (ink.alpha >= COVERING && ink.depth < 1) this.plain(shape, css(this.bench.inks.ground))
    this.brush.fill(this.bench, shape, ink)
  }

  private plain({ path }: Shape, style: string): void {
    this.g.fillStyle = style
    this.g.fill(path)
  }

  fill(): void { if (this.shadowColor === 'transparent') this.paint(this.fillStyle, this.shape) }

  stroke(): void { this.line(this.shape) }

  private line(local: Shape): void { this.pinned(local, (shape, by) => { this.trace(shape, by) }) }

  private trace(shape: Shape, by: DOMMatrix): void {
    const { strokeStyle, g } = this
    const lineWidth = this.lineWidth * Math.hypot(by.a, by.b)
    if (strokeStyle instanceof Fade) {
      const { bench, brush } = this
      g.strokeStyle = strokeStyle.moved(by).native(g, (color) => {
        const ink = bench.inks.read(color)
        return brush.seam?.(bench, shape, ink) ?? brush.letter(bench, ink)
      })
      g.lineWidth = lineWidth
      g.stroke(shape.path)
      return
    }
    if (typeof strokeStyle !== 'string') return
    const ink = this.bench.inks.read(strokeStyle)
    if (ink.alpha <= 0) return
    if (ink.role !== 'ground') { this.brush.stroke(this.bench, shape, ink, lineWidth); return }
    g.strokeStyle = strokeStyle
    g.lineWidth = lineWidth
    g.stroke(shape.path)
  }

  private box(x: number, y: number, width: number, height: number): Shape {
    const path = new Path2D()
    path.rect(x, y, width, height)
    return { path, parts: [{ kind: 'rect', x, y, width, height, round: false }], loose: false, left: x, top: y, right: x + width, bottom: y + height }
  }

  fillRect(x: number, y: number, width: number, height: number): void { this.paint(this.fillStyle, this.box(x, y, width, height)) }
  strokeRect(x: number, y: number, width: number, height: number): void { this.line(this.box(x, y, width, height)) }

  private letters(style: Style): string {
    return typeof style === 'string' ? this.brush.letter(this.bench, this.bench.inks.read(style)) : 'transparent'
  }

  fillText(body: string, x: number, y: number): void {
    this.g.fillStyle = this.letters(this.fillStyle)
    this.g.fillText(body, x, y)
  }

  strokeText(body: string, x: number, y: number): void {
    this.g.strokeStyle = this.letters(this.strokeStyle)
    this.g.lineWidth = this.lineWidth
    this.g.strokeText(body, x, y)
  }

  drawImage(image: CanvasImageSource, x: number, y: number, width: number, height: number): void { this.g.drawImage(image, x, y, width, height) }
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient { return new Fade([x0, y0, x1, y1]) }
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): CanvasGradient { return new Fade([x0, y0, r0, x1, y1, r1]) }
  getImageData(x: number, y: number, width: number, height: number): ImageData { return this.g.getImageData(x, y, width, height) }
  putImageData(image: ImageData, x: number, y: number): void { this.g.putImageData(image, x, y) }
  develop(image: ImageData): void { this.brush.develop?.(this.bench, image) }
}
