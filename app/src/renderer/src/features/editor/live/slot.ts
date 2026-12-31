import { panel, type Context, type Look, type Surface } from './look'
import { bisectRight, roundHalfEven, type Box, type Span } from './scene'

export const STEADY_LEAD = 1.5
export const STEADY_TRAIL = 2
export const REST_STRENGTH = 0.5
export const FREEZE_LEAD = 0.02
export const DIM_SECONDS = 0.2
export const RESUME_SECONDS = 0.4
export const STEADY_RISE = STEADY_LEAD - RESUME_SECONDS

export type SlotPart = 'whole' | 'panel' | 'drawing'

export interface Shot { moment: number; strength: number; share: number }

export interface SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly trail: number
  readonly rise?: number
  readonly flow?: number
  readonly steady?: boolean
  paint(context: Context, look: Look, moment: number): void
  cover?(context: Surface, look: Look, moment: number, scale: number, part?: SlotPart): void
  blend?(context: Surface, look: Look, moment: number, scale: number, shots: readonly Shot[]): void
}

export function shotsAt({ steady, spans, trail, rise = 0 }: Pick<SlotPainter, 'steady' | 'spans' | 'trail' | 'rise'>, moment: number): readonly Shot[] {
  if (steady) return [{ moment, strength: 1, share: 1 }]
  const wakes = spans.map(([start]) => start > 0 ? start + rise : -Infinity)
  const index = bisectRight(wakes, moment) - 1
  if (index < 0) return [{ moment, strength: REST_STRENGTH, share: 1 }]
  const frozen = (place: number) => spans[place][1] - trail - FREEZE_LEAD
  const dimmed = (done: number) => 1 - (1 - REST_STRENGTH) * Math.min(1, done)
  if (moment >= frozen(index)) return [{ moment: frozen(index), strength: dimmed((moment - frozen(index)) / DIM_SECONDS), share: 1 }]
  const back = (moment - wakes[index]) / RESUME_SECONDS
  if (back >= 1) return [{ moment, strength: 1, share: 1 }]
  if (index === 0) return [{ moment, strength: dimmed(1 - back), share: 1 }]
  return [{ moment: frozen(index - 1), strength: REST_STRENGTH, share: 1 }, { moment, strength: 1, share: back }]
}

function frozenLook(look: Look, from: number, to: number): Look {
  return from === to ? look : { ...look, shade: look.shade.map(([at, tone]) => [at + to - from, tone]) }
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

function overlay(context: Surface, slot: SlotPainter, look: Look, { moment, strength }: Shot, scale: number, layer: LayerFactory): void {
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

export function paintFrame(context: Surface, slots: readonly SlotPainter[], look: Look, moment: number, scale: number, layer: LayerFactory): void {
  for (const slot of slots) {
    const shots = shotsAt(slot, moment)
    if (shots.length === 1 && shots[0].strength >= 1) { inside(context, slot, look, moment, scale, 'whole'); continue }
    if (slot.blend) { slot.blend(context, look, moment, scale, shots); continue }
    inside(context, slot, look, moment, scale, 'panel')
    shots.forEach((shot, index) => {
      const covered = shots[index + 1]?.share ?? 0
      const strength = shot.strength * shot.share * (1 - covered)
      if (strength > 0) overlay(context, slot, frozenLook(look, moment, shot.moment), { ...shot, strength }, scale, layer)
    })
  }
}
