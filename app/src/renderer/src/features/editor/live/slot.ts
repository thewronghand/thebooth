import { panel, type Context, type Look, type Surface } from './look'
import { roundHalfEven, spanFade, type Box, type Span } from './scene'

export const STEADY_LEAD = 1.5
export const STEADY_TRAIL = 2
export const REST_STRENGTH = 0.5

export type SlotPart = 'whole' | 'panel' | 'drawing'

export interface SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly flow?: number
  readonly steady?: boolean
  paint(context: Context, look: Look, moment: number): void
  cover?(context: Surface, look: Look, moment: number, scale: number, part?: SlotPart): void
  dimmed?(context: Surface, look: Look, moment: number, scale: number, strength: number): void
}

export function strengthAt({ steady, spans }: Pick<SlotPainter, 'steady' | 'spans'>, moment: number): number {
  return steady ? 1 : REST_STRENGTH + (1 - REST_STRENGTH) * spanFade(spans, moment)
}

export interface FadeLayer {
  context: Surface
  image: CanvasImageSource
}

export type LayerFactory = (width: number, height: number) => FadeLayer | null

function inside(context: Surface, slot: SlotPainter, look: Look, moment: number, scale: number, part: SlotPart): void {
  if (slot.cover) { slot.cover(context, look, moment, scale, part); return }
  const [left, top, right, bottom] = slot.box
  context.save()
  context.beginPath()
  context.rect(left, top, right - left, bottom - top)
  context.clip()
  if (part !== 'drawing') panel(context, look, slot.box, moment)
  if (part !== 'panel') slot.paint(context, look, moment)
  context.restore()
}

export function paintFrame(context: Surface, slots: readonly SlotPainter[], look: Look, moment: number, scale: number, layer: LayerFactory): void {
  for (const slot of slots) {
    const strength = strengthAt(slot, moment)
    if (strength >= 1) { inside(context, slot, look, moment, scale, 'whole'); continue }
    if (slot.dimmed) { slot.dimmed(context, look, moment, scale, strength); continue }
    inside(context, slot, look, moment, scale, 'panel')
    const [left, top, right, bottom] = slot.box
    const width = Math.ceil((right - left) * scale)
    const height = Math.ceil((bottom - top) * scale)
    const faded = layer(width, height)
    context.save()
    context.globalAlpha = roundHalfEven(strength * 255) / 255
    if (faded) {
      faded.context.setTransform(1, 0, 0, 1, 0, 0)
      faded.context.clearRect(0, 0, width, height)
      faded.context.setTransform(scale, 0, 0, scale, -left * scale, -top * scale)
      inside(faded.context, slot, look, moment, scale, 'drawing')
      context.drawImage(faded.image, 0, 0, width, height, left, top, width / scale, height / scale)
    } else {
      inside(context, slot, look, moment, scale, 'drawing')
    }
    context.restore()
  }
}
