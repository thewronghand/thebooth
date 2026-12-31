import { color, type Context, type Look } from './look'
import { SUNG, UPCOMING } from './palette'
import { visibleSpans, type Box, type Scene, type Span } from './scene'
import { STEADY_LEAD, STEADY_RISE, STEADY_TRAIL, type SlotPainter } from './slot'
import { Bands } from './sound'

const LINES = 16
const NEW_LINES = 4
const LINE_SECONDS = 0.12
const TOP_SHARE = 0.24
const DEPTH_SHARE = 0.7
const RISE_SHARE = 0.17
const SIDE_SHARE = 0.03
const POINTS = 62
const OLDEST = 0.4

export class Ridge implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly trail = STEADY_TRAIL
  readonly rise = STEADY_RISE
  readonly steady: boolean
  private readonly bands: Bands

  constructor(scene: Scene, box: Box) {
    this.box = box
    this.spans = visibleSpans(scene.notes, STEADY_LEAD, STEADY_TRAIL)
    this.steady = scene.source !== 'vocals'
    this.bands = new Bands(scene.sound)
  }

  paint(context: Context, look: Look, moment: number): void {
    const [left, top, right, bottom] = this.box
    const [width, height] = [right - left, bottom - top]
    context.lineCap = 'butt'
    context.lineJoin = 'round'
    context.lineWidth = 1.3
    for (let line = 0; line < LINES; line++) {
      const past = moment - (LINES - 1 - line) * LINE_SECONDS
      const base = top + height * (TOP_SHARE + line / LINES * DEPTH_SHARE)
      context.beginPath()
      for (let point = 0; point <= POINTS; point++) {
        const place = point / POINTS
        const rise = this.bands.curve(past, place) * Math.sin(place * Math.PI) ** 0.5
        const [x, y] = [left + width * (SIDE_SHARE + place * (1 - 2 * SIDE_SHARE)), base - height * RISE_SHARE * rise]
        if (point === 0) context.moveTo(x, y)
        else context.lineTo(x, y)
      }
      context.strokeStyle = color(look, line >= LINES - NEW_LINES ? SUNG : UPCOMING, moment, undefined, OLDEST + (1 - OLDEST) * line / (LINES - 1))
      context.stroke()
    }
  }
}
