import { CELL, DotCanvas } from './dotCanvas'
import { panel, type Context, type Look, type Surface } from './look'
import type { Box, Span } from './scene'
import type { SlotPainter, SlotPart } from './slot'

const SHARP_PIXELS = 2
const NUDGE = 1e-6
const SURFACE_FAILED = '도트 그림판을 만들지 못했습니다.'

interface Sheet { image: OffscreenCanvas; context: OffscreenCanvasRenderingContext2D; data: ImageData }

export function steppedMoment(moment: number, flow: number | undefined): number {
  return flow === undefined ? moment : Math.floor(moment * flow / CELL + NUDGE) * CELL / flow
}

export class Dots implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly trail: number
  readonly rise?: number
  readonly steady: boolean
  private readonly canvas: DotCanvas
  private sheet: Sheet | null = null

  constructor(readonly painter: SlotPainter, private readonly dithered = false) {
    this.box = painter.box
    this.spans = painter.spans
    this.trail = painter.trail
    this.rise = painter.rise
    this.steady = painter.steady ?? false
    this.canvas = new DotCanvas(painter.box)
  }

  paint(context: Context, look: Look, moment: number): void { this.painter.paint(context, look, moment) }

  cover(target: Surface, { shade, opacity, bare, recolor }: Look, moment: number, scale: number, part: SlotPart = 'whole'): void {
    const look: Look = { shade, opacity, bare, recolor }
    const { canvas, painter, box: [left, top] } = this
    const stepped = steppedMoment(moment, painter.flow)
    canvas.clear()
    canvas.screened = false
    if (part !== 'drawing') panel(canvas, look, painter.box, stepped)
    canvas.screened = this.dithered
    if (part !== 'panel') painter.paint(canvas, look, stepped)
    this.sheet ??= this.open()
    const { image, context, data } = this.sheet
    context.putImageData(data, 0, 0)
    target.save()
    target.imageSmoothingEnabled = CELL * scale < SHARP_PIXELS
    target.drawImage(image, left, top, canvas.width * CELL, canvas.height * CELL)
    target.restore()
  }

  private open(): Sheet {
    const { width, height, pixels } = this.canvas
    const image = new OffscreenCanvas(width, height)
    const context = image.getContext('2d')
    if (!context) throw new Error(SURFACE_FAILED)
    return { image, context, data: new ImageData(pixels, width, height) }
  }
}
