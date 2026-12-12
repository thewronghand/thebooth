import { panel, type Context, type Look } from './look'
import { spanFade, type Box, type Span } from './scene'

export interface SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  paint(context: Context, look: Look, moment: number): void
}

export interface FadeLayer {
  context: Context
  image: CanvasImageSource
}

export type LayerFactory = (width: number, height: number) => FadeLayer

function inside(context: Context, slot: SlotPainter, look: Look, moment: number): void {
  const [left, top, right, bottom] = slot.box
  context.save()
  context.beginPath()
  context.rect(left, top, right - left, bottom - top)
  context.clip()
  panel(context, look, slot.box, moment)
  slot.paint(context, look, moment)
  context.restore()
}

export function paintFrame(context: Context, slots: readonly SlotPainter[], look: Look, moment: number, scale: number, layer: LayerFactory): void {
  for (const slot of slots) {
    const fade = spanFade(slot.spans, moment)
    if (fade <= 0) continue
    if (fade >= 1) { inside(context, slot, look, moment); continue }
    const [left, top, right, bottom] = slot.box
    const width = Math.ceil((right - left) * scale)
    const height = Math.ceil((bottom - top) * scale)
    const faded = layer(width, height)
    faded.context.setTransform(1, 0, 0, 1, 0, 0)
    faded.context.clearRect(0, 0, width, height)
    faded.context.setTransform(scale, 0, 0, scale, -left * scale, -top * scale)
    inside(faded.context, slot, look, moment)
    context.save()
    context.globalAlpha = Math.round(fade * 255) / 255
    context.drawImage(faded.image, left, top, width / scale, height / scale)
    context.restore()
  }
}
