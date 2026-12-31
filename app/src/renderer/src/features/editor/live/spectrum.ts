import { color, text, type Context, type Look } from './look'
import { INK, LABEL, SUNG, UPCOMING } from './palette'
import { visibleSpans, type Box, type Scene, type Span } from './scene'
import { STEADY_LEAD, STEADY_RISE, STEADY_TRAIL, type SlotPainter } from './slot'
import { Bands } from './sound'

const MANY = 32
const FEW = 16
const MIN_STEP = 6
const BAR_SHARE = 0.62
const HEIGHT_SHARE = 0.72
const BASE_SHARE = 0.94
const BRIGHT = 0.72
const CAP_GAP = 4
const CAP_HEIGHT = 2
const HOLD_SECONDS = 0.15
const FALL_SECONDS = 0.8
const CELL = 2

export class Spectrum implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly trail = STEADY_TRAIL
  readonly rise = STEADY_RISE
  readonly steady: boolean
  private readonly bands: Bands
  private readonly columns: number
  private readonly step: number
  private readonly left: number

  constructor(scene: Scene, box: Box, dots = false) {
    this.box = box
    this.spans = visibleSpans(scene.notes, STEADY_LEAD, STEADY_TRAIL)
    this.steady = scene.source !== 'vocals'
    this.bands = new Bands(scene.sound)
    const width = (box[2] - box[0]) * 0.92
    if (dots) {
      this.step = Math.max(MIN_STEP, Math.round(width / MANY / CELL) * CELL)
      this.columns = Math.floor(width / this.step)
    } else {
      this.columns = width / MANY < MIN_STEP ? FEW : MANY
      this.step = width / this.columns
    }
    this.left = (box[0] + box[2] - this.step * this.columns + this.step * (1 - BAR_SHARE)) / 2
  }

  private value(moment: number, column: number): number {
    const share = this.bands.count / this.columns
    let value = 0
    for (let band = Math.floor(column * share); band < (column + 1) * share; band++) value = Math.max(value, this.bands.at(moment, band))
    return value
  }

  peak(moment: number, column: number): number {
    let peak = this.value(moment, column)
    const { rate } = this.bands
    for (let index = Math.floor(moment * rate); index >= 0; index--) {
      const drop = (moment - index / rate - HOLD_SECONDS) / FALL_SECONDS
      if (drop >= 1) break
      peak = Math.max(peak, this.value(index / rate, column) - Math.max(0, drop))
    }
    return peak
  }

  paint(context: Context, look: Look, moment: number): void {
    const [left, top, , bottom] = this.box
    const height = bottom - top
    const base = top + height * BASE_SHARE
    const width = Math.max(CELL, this.step * BAR_SHARE)
    const [bright, soft, cap] = [SUNG, UPCOMING, INK].map((paints) => color(look, paints, moment))
    for (let column = 0; column < this.columns; column++) {
      const x = this.left + column * this.step
      const value = this.value(moment, column)
      const tall = value * height * HEIGHT_SHARE
      if (tall >= 1) {
        context.fillStyle = value > BRIGHT ? bright : soft
        context.fillRect(x, base - tall, width, tall)
      }
      context.fillStyle = cap
      context.fillRect(x, base - this.peak(moment, column) * height * HEIGHT_SHARE - CAP_GAP - CAP_HEIGHT, width, CAP_HEIGHT)
    }
    text(context, look, [left + 10, top + 14], { body: 'SPECTRUM', size: 11, paints: LABEL }, moment)
  }
}
