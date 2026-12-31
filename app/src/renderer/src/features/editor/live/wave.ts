import { color, type Context, type Look } from './look'
import { GRID, SUNG, faded } from './palette'
import { visibleSpans, type Box, type Scene, type Span } from './scene'
import { STEADY_LEAD, STEADY_RISE, STEADY_TRAIL, type SlotPainter } from './slot'
import { Wave } from './sound'

const COLUMNS = 8
const WINDOW_SECONDS = 0.04
const HEIGHT_SHARE = 0.42

export class Waveform implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly trail = STEADY_TRAIL
  readonly rise = STEADY_RISE
  readonly steady: boolean
  private readonly wave: Wave

  constructor(scene: Scene, box: Box) {
    this.box = box
    this.spans = visibleSpans(scene.notes, STEADY_LEAD, STEADY_TRAIL)
    this.steady = scene.source !== 'vocals'
    this.wave = new Wave(scene.sound)
  }

  paint(context: Context, look: Look, moment: number): void {
    const [left, top, right, bottom] = this.box
    const [width, height] = [right - left, bottom - top]
    const middle = top + height / 2
    context.lineCap = 'butt'
    context.lineJoin = 'round'
    context.lineWidth = 1
    context.beginPath()
    for (let column = 1; column < COLUMNS; column++) {
      context.moveTo(left + width * column / COLUMNS, top)
      context.lineTo(left + width * column / COLUMNS, bottom)
    }
    context.moveTo(left, middle)
    context.lineTo(right, middle)
    context.strokeStyle = color(look, faded(GRID, 0xD0), moment)
    context.stroke()
    const count = Math.max(1, Math.round(WINDOW_SECONDS * this.wave.rate))
    const start = this.wave.steadyStart(moment)
    context.beginPath()
    for (let index = 0; index <= count; index++) {
      const [x, y] = [left + width * index / count, middle - this.wave.sample(start + index) * height * HEIGHT_SHARE]
      if (index === 0) context.moveTo(x, y)
      else context.lineTo(x, y)
    }
    context.lineWidth = 2
    context.strokeStyle = color(look, SUNG, moment)
    context.stroke()
  }
}
