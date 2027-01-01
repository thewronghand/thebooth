import type { CraftStyle } from '../../visualizer'
import { CHANGE_SECONDS, clipTo, panel, toneAt, type Context, type Look, type Surface } from '../look'
import type { Tone } from '../palette'
import type { Box, Span } from '../scene'
import type { SlotPainter, SlotPart } from '../slot'
import { craftCanvas, paletteInks } from './craft'
import type { CraftCanvas, Native } from './craftCanvas'

const SURFACE_FAILED = '그림판을 만들지 못했습니다.'

interface Sheet { image: OffscreenCanvas; context: Native; canvas: CraftCanvas; scale: number; left: number; top: number }

export class Crafted implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly trail: number
  readonly rise?: number
  readonly steady: boolean
  private readonly sheets: Partial<Record<Tone, Sheet>> = {}

  constructor(readonly painter: SlotPainter, private readonly style: CraftStyle) {
    this.box = painter.box
    this.spans = painter.spans
    this.trail = painter.trail
    this.rise = painter.rise
    this.steady = painter.steady ?? false
  }

  paint(context: Context, look: Look, moment: number): void { this.painter.paint(context, look, moment) }

  cover(target: Surface, look: Look, moment: number, scale: number, part: SlotPart = 'whole'): void {
    if (part !== 'drawing') panel(target, look, this.box, moment)
    if (part === 'panel') return
    const [current, following, amount] = toneAt(look.shade, moment, CHANGE_SECONDS)
    const sheet = this.drawn(current, look, moment, scale)
    if (amount > 0) this.fade(sheet, this.drawn(following, look, moment, scale), amount)
    const { image, left, top } = sheet
    target.drawImage(image, left / scale, top / scale, image.width / scale, image.height / scale)
  }

  private fade({ context, image: { width, height } }: Sheet, { image }: Sheet, amount: number): void {
    context.save()
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.globalCompositeOperation = 'destination-in'
    context.globalAlpha = 1 - amount
    context.fillStyle = '#000'
    context.fillRect(0, 0, width, height)
    context.globalCompositeOperation = 'lighter'
    context.globalAlpha = amount
    context.drawImage(image, 0, 0)
    context.restore()
  }

  private drawn(tone: Tone, look: Look, moment: number, scale: number): Sheet {
    const sheet = this.open(tone, scale)
    const { image, context, canvas } = sheet
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, image.width, image.height)
    context.setTransform(scale, 0, 0, scale, -sheet.left, -sheet.top)
    canvas.save()
    clipTo(canvas, ...this.box)
    this.painter.paint(canvas, { ...look, shade: [[0, tone]] }, moment)
    canvas.restore()
    return sheet
  }

  private open(tone: Tone, scale: number): Sheet {
    const known = this.sheets[tone]
    if (known?.scale === scale) return known
    const [x0, y0, x1, y1] = this.box
    const [left, top] = [Math.floor(x0 * scale), Math.floor(y0 * scale)]
    const image = new OffscreenCanvas(Math.max(1, Math.ceil(x1 * scale) - left), Math.max(1, Math.ceil(y1 * scale) - top))
    const context = image.getContext('2d')
    if (!context) throw new Error(SURFACE_FAILED)
    const canvas = craftCanvas(context, this.style, paletteInks(this.style, tone), { width: x1 - x0, height: y1 - y0, unit: 1, device: scale, origin: [x0, y0] })
    const sheet = { image, context, canvas, scale, left, top }
    this.sheets[tone] = sheet
    return sheet
  }
}
