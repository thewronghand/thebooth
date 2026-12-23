import { panel, type Context, type Look, type Surface } from './look'
import { roundHalfEven, spanFade, type Box, type Span } from './scene'

export interface SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly flow?: number
  paint(context: Context, look: Look, moment: number): void
  cover?(context: Surface, look: Look, moment: number, scale: number): void
}

export interface FadeLayer {
  context: Surface
  image: CanvasImageSource
}

export type LayerFactory = (width: number, height: number) => FadeLayer | null

function inside(context: Surface, slot: SlotPainter, look: Look, moment: number, scale: number): void {
  if (slot.cover) { slot.cover(context, look, moment, scale); return }
  const [left, top, right, bottom] = slot.box
  context.save()
  context.beginPath()
  context.rect(left, top, right - left, bottom - top)
  context.clip()
  panel(context, look, slot.box, moment)
  slot.paint(context, look, moment)
  context.restore()
}

export function paintFrame(context: Surface, slots: readonly SlotPainter[], look: Look, moment: number, scale: number, layer: LayerFactory): void {
  for (const slot of slots) {
    const fade = spanFade(slot.spans, moment)
    if (fade <= 0) continue
    if (fade >= 1) { inside(context, slot, look, moment, scale); continue }
    const [left, top, right, bottom] = slot.box
    const width = Math.ceil((right - left) * scale)
    const height = Math.ceil((bottom - top) * scale)
    const faded = layer(width, height)
    context.save()
    context.globalAlpha = roundHalfEven(fade * 255) / 255
    if (faded) {
      faded.context.setTransform(1, 0, 0, 1, 0, 0)
      faded.context.clearRect(0, 0, width, height)
      faded.context.setTransform(scale, 0, 0, scale, -left * scale, -top * scale)
      inside(faded.context, slot, look, moment, scale)
      context.drawImage(faded.image, 0, 0, width, height, left, top, width / scale, height / scale)
    } else {
      inside(context, slot, look, moment, scale)
    }
    context.restore()
  }
}
