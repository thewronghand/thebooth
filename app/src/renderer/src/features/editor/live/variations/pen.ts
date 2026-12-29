import { color, text, type Anchor, type Context, type Look } from '../look'
import { GRID, LABEL, PANEL, type Paints } from '../palette'
import type { Box } from '../scene'

export type Point = readonly [x: number, y: number]
export type Segment = readonly [x0: number, y0: number, x1: number, y1: number]
export interface Tag { size?: number; anchor?: Anchor; paints?: Paints; bold?: boolean }

const ARC_PIECE = Math.PI / 4
const DESIGN_SIDE = 232
const TITLE_SIZE = 11
const ROOMY = 150
export const PAPER: Paints = { dark: [PANEL.dark, 0], light: [PANEL.light, 0] }

export class Pen {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly x: number
  readonly y: number
  readonly side: number
  readonly unit: number

  constructor(private readonly context: Context, private readonly look: Look, private readonly moment: number, box: Box) {
    this.left = box[0]
    this.top = box[1]
    this.width = box[2] - box[0]
    this.height = box[3] - box[1]
    this.x = (box[0] + box[2]) / 2
    this.y = (box[1] + box[3]) / 2
    this.side = Math.min(this.width, this.height)
    this.unit = this.side / DESIGN_SIDE
    context.lineCap = 'round'
    context.lineJoin = 'round'
  }

  at(across: number, down: number): Point {
    return [this.left + this.width * across, this.top + this.height * down]
  }

  private ink(paints: Paints, strength: number): string {
    return color(this.look, paints, this.moment, undefined, Math.max(0, Math.min(1, strength)))
  }

  private trace(points: readonly Point[], closed: boolean): void {
    this.context.beginPath()
    points.forEach(([x, y], index) => { if (index === 0) this.context.moveTo(x, y); else this.context.lineTo(x, y) })
    if (closed && points.length > 0) this.context.lineTo(points[0][0], points[0][1])
  }

  private finish(paints: Paints, width: number, strength: number): void {
    this.context.lineWidth = width
    this.context.strokeStyle = this.ink(paints, strength)
    this.context.stroke()
  }

  line(points: readonly Point[], paints: Paints, width = 1.5, strength = 1): void {
    this.trace(points, false)
    this.finish(paints, width, strength)
  }

  loop(points: readonly Point[], paints: Paints, width = 1.5, strength = 1): void {
    this.trace(points, true)
    this.finish(paints, width, strength)
  }

  area(points: readonly Point[], paints: Paints, strength = 1): void {
    this.trace(points, true)
    this.context.fillStyle = this.ink(paints, strength)
    this.context.fill()
  }

  segments(lines: readonly Segment[], paints: Paints, width = 1, strength = 1): void {
    if (lines.length === 0) return
    this.context.beginPath()
    for (const [x0, y0, x1, y1] of lines) { this.context.moveTo(x0, y0); this.context.lineTo(x1, y1) }
    this.finish(paints, width, strength)
  }

  grid(lines: readonly Segment[], strength = 1): void { this.segments(lines, { dark: [GRID.dark[0], 0xC0], light: [GRID.light[0], 0xB0] }, 1, strength) }

  dot(x: number, y: number, radius: number, paints: Paints, strength = 1): void {
    if (radius <= 0) return
    this.context.beginPath()
    this.context.arc(x, y, radius, 0, Math.PI * 2)
    this.context.fillStyle = this.ink(paints, strength)
    this.context.fill()
  }

  circle(x: number, y: number, radius: number, paints: Paints, width = 1, strength = 1): void {
    if (radius <= 0) return
    this.context.beginPath()
    this.context.arc(x, y, radius, 0, Math.PI * 2)
    this.finish(paints, width, strength)
  }

  arc(x: number, y: number, radius: number, from: number, to: number, paints: Paints, width = 1.5, strength = 1): void {
    if (to <= from || radius <= 0) return
    const pieces = Math.max(1, Math.ceil((to - from) / ARC_PIECE))
    this.context.beginPath()
    this.context.moveTo(x + Math.cos(from) * radius, y + Math.sin(from) * radius)
    for (let piece = 0; piece < pieces; piece++) {
      this.context.arc(x, y, radius, from + (to - from) * piece / pieces, from + (to - from) * (piece + 1) / pieces)
    }
    this.finish(paints, width, strength)
  }

  bar(x: number, y: number, width: number, height: number, paints: Paints, strength = 1): void {
    if (width <= 0 || height <= 0) return
    this.context.fillStyle = this.ink(paints, strength)
    this.context.fillRect(x, y, width, height)
  }

  frame(x: number, y: number, width: number, height: number, paints: Paints, strength = 1): void {
    this.context.lineWidth = 1
    this.context.strokeStyle = this.ink(paints, strength)
    this.context.strokeRect(x, y, width, height)
  }

  label(x: number, y: number, body: string, { size = TITLE_SIZE, anchor = 'center', paints = LABEL, bold = false }: Tag = {}): void {
    text(this.context, this.look, [x, y], { body, size, paints, anchor, bold }, this.moment)
  }

  get roomy(): boolean { return this.side >= ROOMY }

  title(body: string): void {
    if (this.roomy) this.label(this.left + 10, this.top + 14, body, { anchor: 'left' })
  }
}
