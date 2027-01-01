import type { DitherScreen } from '../craft/ditherScreen'
import { DotSteps } from './dotSteps'
import { FONT_FAMILY } from '../look'
import { clamp } from './track'

export type Point = readonly [x: number, y: number]
export interface Canvas extends Pick<OffscreenCanvasRenderingContext2D,
  'save' | 'restore' | 'beginPath' | 'closePath' | 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'arc' | 'ellipse' | 'clip' | 'fill' | 'stroke' | 'fillRect' | 'strokeRect' |
  'fillText' | 'measureText' | 'translate' | 'rotate' | 'scale' | 'createLinearGradient' | 'createRadialGradient' | 'getImageData' | 'globalAlpha' | 'globalCompositeOperation' |
  'fillStyle' | 'strokeStyle' | 'lineWidth' | 'lineCap' | 'lineJoin' | 'font' | 'textAlign' | 'textBaseline' | 'imageSmoothingQuality'> {
  drawImage(image: CanvasImageSource, x: number, y: number, width: number, height: number): void
  putImageData(image: ImageData, x: number, y: number): void
}
type Rgb = readonly [number, number, number]

export interface Colors { ground: string; ink: string; hues: readonly string[] }
export interface Lettering { size?: number; align?: CanvasTextAlign; bold?: boolean; turn?: number }

const DESIGN = 232
const ROOMY = 150

function parse(color: string): Rgb {
  return [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16)]
}

export const isPaper = ({ ground }: Colors): boolean => parse(ground).reduce((sum, value) => sum + value) > 382

export interface Grain { scale: number; glow: number; dots: boolean; screen?: DitherScreen; develop?: (image: ImageData) => void }

export class Stage {
  readonly unit: number
  readonly side: number
  readonly x: number
  readonly y: number
  readonly paper: boolean
  readonly glow: number
  private readonly scale: number
  private readonly steps: DotSteps | null
  private readonly screen?: DitherScreen
  private readonly late: (() => void)[] = []
  readonly develop?: (image: ImageData) => void
  readonly flat: boolean
  private readonly ink: Rgb
  private readonly hues: readonly Rgb[]

  constructor(readonly g: Canvas, readonly width: number, readonly height: number, readonly colors: Colors, { scale, glow, dots, screen, develop }: Grain) {
    this.scale = scale
    this.glow = glow
    this.screen = screen
    this.develop = develop
    this.flat = screen !== undefined || develop !== undefined
    this.steps = dots ? new DotSteps([colors.ground, ...colors.hues, colors.ink].map(parse)) : null
    this.side = Math.min(width, height)
    this.unit = this.side / DESIGN
    this.x = width / 2
    this.y = height / 2
    this.ink = parse(colors.ink)
    this.hues = colors.hues.map(parse)
    this.paper = isPaper(colors)
  }

  step(): void {
    if (this.steps && !this.screen) this.redraw(this.steps)
  }

  finish(): void {
    if (!this.screen) return
    const { screen, late } = this
    this.redraw(screen)
    if (late.length === 0) return
    for (const write of late.splice(0)) write()
    this.redraw({ apply: (dots) => { screen.snap(dots) } })
  }

  private redraw(steps: Pick<DotSteps, 'apply'>): void {
    const dots = this.g.getImageData(0, 0, this.width, this.height)
    steps.apply(dots)
    this.g.putImageData(dots, 0, 0)
  }

  readonly hollow = -2
  readonly accent = 0.67

  block(x: number, y: number, width: number, height: number): void {
    this.g.fillStyle = this.colors.ground
    this.g.fillRect(x, y, width, height)
  }

  get dotted(): boolean { return this.steps !== null }

  get white(): readonly number[] { return this.ink }

  shade(key: 'black' | 'white' | 'gleam'): string {
    const ground = parse(this.colors.ground)
    const [dark, bright] = this.paper ? [this.ink, [255, 255, 255]] : [ground, this.ink]
    const part = { black: 0.07, gleam: 0.18, white: 0.97 }[key]
    return `rgb(${[0, 1, 2].map((channel) => Math.round(dark[channel] + (bright[channel] - dark[channel]) * part)).join(',')})`
  }

  get noteGap(): number { return Math.max(this.unit * 1.3, 1.5) }

  get roomy(): boolean { return this.side / this.scale >= ROOMY }

  private rgb(place: number): Rgb {
    if (place === this.hollow) return parse(this.colors.ground)
    if (place < 0) return this.ink
    const spot = clamp(place) * (this.hues.length - 1)
    const index = Math.min(Math.floor(spot), this.hues.length - 2)
    const [from, to] = [this.hues[index], this.hues[index + 1]]
    return [0, 1, 2].map((channel) => Math.round(from[channel] + (to[channel] - from[channel]) * (spot - index))) as unknown as Rgb
  }

  color(place: number, alpha = 1): string {
    const [red, green, blue] = this.rgb(place)
    return `rgba(${red},${green},${blue},${clamp(alpha).toFixed(3)})`
  }

  add(draw: () => void): void {
    this.g.globalCompositeOperation = this.paper ? 'multiply' : 'lighter'
    draw()
    this.g.globalCompositeOperation = 'source-over'
  }

  trace(points: readonly Point[], closed = false): void {
    this.g.beginPath()
    points.forEach(([x, y], index) => { if (index === 0) this.g.moveTo(x, y); else this.g.lineTo(x, y) })
    if (closed) this.g.closePath()
  }

  bend(points: readonly Point[], closed = false): void {
    const { g } = this
    const count = points.length
    g.beginPath()
    if (count < 3) { this.trace(points, closed); return }
    const middle = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    if (closed) {
      g.moveTo(...middle(points[count - 1], points[0]))
      points.forEach((point, index) => { g.quadraticCurveTo(...point, ...middle(point, points[(index + 1) % count])) })
      g.closePath()
      return
    }
    g.moveTo(...points[0])
    for (let index = 1; index < count - 1; index++) g.quadraticCurveTo(...points[index], ...middle(points[index], points[index + 1]))
    g.lineTo(...points[count - 1])
  }

  stroke(place: number, alpha = 1, width = 1): void {
    this.g.strokeStyle = this.color(place, alpha)
    this.g.lineWidth = width * this.unit
    this.g.stroke()
  }

  fill(place: number, alpha = 1): void {
    this.g.fillStyle = this.color(place, alpha)
    this.g.fill()
  }

  line(from: Point, to: Point, place: number, alpha = 1, width = 1): void {
    this.g.beginPath()
    this.g.moveTo(...from)
    this.g.lineTo(...to)
    this.stroke(place, alpha, width)
  }

  disc(x: number, y: number, radius: number, place: number, alpha = 1): void {
    if (radius <= 0) return
    this.g.beginPath()
    this.g.arc(x, y, radius, 0, Math.PI * 2)
    this.fill(place, alpha)
  }

  ring(x: number, y: number, radius: number, place: number, alpha = 1, width = 1): void {
    if (radius <= 0) return
    this.g.beginPath()
    this.g.arc(x, y, radius, 0, Math.PI * 2)
    this.stroke(place, alpha, width)
  }

  bar(x: number, y: number, width: number, height: number, place: number, alpha = 1): void {
    this.g.fillStyle = this.color(place, alpha)
    this.g.fillRect(x, y, width, height)
  }

  text(x: number, y: number, body: string, place: number, alpha = 1, lettering: Lettering = {}): void {
    if (this.screen) this.late.push(() => { this.write(x, y, body, place, alpha, lettering) })
    else this.write(x, y, body, place, alpha, lettering)
  }

  private write(x: number, y: number, body: string, place: number, alpha: number, { size = 9, align = 'left', bold = false, turn = 0 }: Lettering): void {
    const { g } = this
    g.font = `${bold ? 700 : 400} ${size * this.unit}px "${FONT_FAMILY}", monospace`
    g.textAlign = align
    g.textBaseline = 'middle'
    g.fillStyle = this.color(place, alpha)
    if (turn === 0) { g.fillText(body, x, y); return }
    g.save()
    g.translate(x, y)
    g.rotate(turn)
    g.fillText(body, 0, 0)
    g.restore()
  }

  label(x: number, y: number, body: string, align: CanvasTextAlign = 'left', alpha = 0.55): void {
    if (this.roomy) this.text(x, y, body, -1, alpha, { size: 6.5, align })
  }
}

export type Drawing = (stage: Stage, moment: number) => void
