import { INK, LABEL, SUNG, TEAL, UPCOMING } from '../palette'
import type { Pen, Point, Segment } from './pen'
import { clamp, mix, Variation } from './sense'

const TURN = Math.PI * 2

export class MirrorBars extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const count = pen.width > 300 ? 48 : 24
    const step = pen.width * 0.92 / count
    for (let index = 0; index < count; index++) {
      const place = Math.abs(index + 0.5 - count / 2) / (count / 2)
      const value = this.bands.curve(moment, place)
      const tall = Math.max(1, value * pen.height * 0.4)
      const x = pen.left + pen.width * 0.04 + index * step + step * 0.2
      pen.bar(x, pen.y - tall, step * 0.6, tall, value > 0.6 ? SUNG : UPCOMING)
      pen.bar(x, pen.y + 2, step * 0.6, tall * 0.55, TEAL, 0.5)
    }
  }
}

export class Sunburst extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const rays = 72
    const inner = pen.side * (0.17 + 0.03 * this.pulse(moment))
    const bright: Segment[] = []
    const soft: Segment[] = []
    for (let ray = 0; ray < rays; ray++) {
      const place = Math.abs((ray / rays * 2) - 1)
      const value = this.bands.curve(moment, place)
      const angle = ray / rays * TURN + Math.PI / 2
      const outer = inner + pen.side * (0.02 + 0.27 * value)
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
      ;(value > 0.55 ? bright : soft).push([pen.x + cos * inner, pen.y + sin * inner, pen.x + cos * outer, pen.y + sin * outer])
    }
    pen.segments(soft, UPCOMING, 2)
    pen.segments(bright, SUNG, 2.5)
    pen.circle(pen.x, pen.y, inner - 6 * pen.unit, TEAL, 1.5)
    if (pen.roomy) pen.label(pen.x, pen.y, String(this.beats.bpm), { size: 24 * pen.unit, paints: INK, bold: true })
  }
}

export class Waterfall extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const seconds = 4
    const rows = 16
    const columns = Math.min(64, Math.round(pen.width / 8))
    const stepX = pen.width * 0.94 / columns
    const stepY = pen.height * 0.82 / rows
    const slot = seconds / columns
    const now = Math.floor(moment / slot)
    const shift = (moment / slot - now) * stepX
    for (let column = 0; column < columns; column++) {
      const past = (now - column) * slot
      if (past < 0) break
      const x = pen.left + pen.width * 0.97 - (column + 1) * stepX - shift
      if (x < pen.left) break
      for (let row = 0; row < rows; row++) {
        const value = this.bands.at(past, Math.floor(row * this.bands.count / rows))
        if (value < 0.08) continue
        const y = pen.top + pen.height * 0.94 - (row + 1) * stepY
        pen.bar(x, y + 1, stepX - 1, stepY - 1, value > 0.6 ? SUNG : TEAL, value * 1.1)
      }
    }
    pen.title('WATERFALL')
  }
}

export class LedStack extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const columns = pen.width > 300 ? 20 : pen.roomy ? 10 : 6
    const cells = pen.roomy ? 12 : 9
    const stepX = pen.width * 0.88 / columns
    const stepY = pen.height * 0.84 / cells
    for (let column = 0; column < columns; column++) {
      const lit = this.bands.curve(moment, column / (columns - 1)) * cells
      for (let cell = 0; cell < cells; cell++) {
        const x = pen.left + pen.width * 0.06 + column * stepX
        const y = pen.top + pen.height * 0.92 - (cell + 1) * stepY
        const on = cell < Math.round(lit)
        pen.bar(x + 1, y + 1, stepX - 4, stepY - 3, cell >= cells * 0.75 ? INK : cell >= cells * 0.45 ? SUNG : UPCOMING, on ? 1 : 0.1)
      }
    }
  }
}

export class LoudnessTape extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const step = 5
    const count = Math.floor(pen.width * 0.94 / step)
    const slot = 0.08
    const first = Math.floor(moment / slot)
    const top: Point[] = []
    for (let index = 0; index < count; index++) {
      const at = (first - (count - 1 - index)) * slot
      if (at < 0) continue
      const value = this.power(at) ** 1.8 * 1.6
      const x = pen.left + pen.width * 0.03 + index * step
      const tall = clamp(value * pen.height * 0.75, 1, pen.height * 0.8)
      pen.bar(x, pen.y - tall / 2, 3, tall, index === count - 1 ? INK : UPCOMING)
      let mean = 0
      for (let back = 0; back < 10; back++) mean += clamp(this.power(Math.max(0, at - back * slot)) ** 1.8 * 1.6) / 10
      top.push([x, pen.y - mean * pen.height * 0.42])
    }
    pen.line(top, SUNG, 2)
    pen.title('LOUDNESS')
  }
}

export class PhaseLoop extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const radius = pen.side * 0.42
    pen.circle(pen.x, pen.y, radius, LABEL, 1, 0.4)
    pen.grid([[pen.x - radius, pen.y, pen.x + radius, pen.y], [pen.x, pen.y - radius, pen.x, pen.y + radius]])
    const start = this.wave.steadyStart(moment)
    const lag = Math.round(this.wave.rate * 0.004)
    for (let layer = 2; layer >= 0; layer--) {
      const points: Point[] = []
      for (let index = 0; index < 90; index++) {
        const spot = start - layer * 90 + index
        points.push([pen.x + clamp(this.wave.sample(spot) * 1.5, -1) * radius * 0.92, pen.y - clamp(this.wave.sample(spot + lag) * 1.5, -1) * radius * 0.92])
      }
      pen.line(points, layer === 0 ? SUNG : TEAL, layer === 0 ? 2 : 1, 1 - layer * 0.35)
    }
  }
}

export class WaveHalo extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const start = this.wave.steadyStart(moment)
    const count = 120
    for (const [layer, paints] of [[2, TEAL], [1, UPCOMING], [0, SUNG]] as const) {
      const base = pen.side * (0.24 + layer * 0.07)
      const points: Point[] = []
      for (let index = 0; index < count; index++) {
        const seam = Math.min(1, index / 14, (count - index) / 14)
        const value = this.wave.sample(start - layer * 40 + index) * seam
        const angle = index / count * TURN - Math.PI / 2
        const radius = base + value * pen.side * 0.1
        points.push([pen.x + Math.cos(angle) * radius, pen.y + Math.sin(angle) * radius])
      }
      pen.loop(points, paints, layer === 0 ? 2.5 : 1.2, 1 - layer * 0.3)
    }
    pen.dot(pen.x, pen.y, pen.side * (0.03 + 0.09 * this.power(moment, 0, 0.3)), SUNG)
  }
}

export class TwinNeedles extends Variation {
  private needle(pen: Pen, x: number, y: number, radius: number, value: number, name: string): void {
    const [from, to] = [Math.PI * 1.2, Math.PI * 1.8]
    pen.arc(x, y, radius, from, to, LABEL, 1.5)
    pen.arc(x, y, radius, mix(from, to, 0.75), to, SUNG, 4)
    const ticks: Segment[] = []
    for (let tick = 0; tick <= 10; tick++) {
      const angle = mix(from, to, tick / 10)
      const inner = radius * (tick % 5 === 0 ? 0.88 : 0.93)
      ticks.push([x + Math.cos(angle) * inner, y + Math.sin(angle) * inner, x + Math.cos(angle) * radius, y + Math.sin(angle) * radius])
    }
    pen.segments(ticks, LABEL, 1)
    const angle = mix(from, to, clamp(value * 1.25))
    pen.line([[x, y], [x + Math.cos(angle) * radius * 0.96, y + Math.sin(angle) * radius * 0.96]], INK, 2)
    pen.dot(x, y, radius * 0.05, INK)
    pen.label(x - radius * 0.5, y - radius * 0.06, name, { size: 10 })
  }

  protected draw(pen: Pen, moment: number): void {
    const settle = (from: number, to: number) => (this.power(moment, from, to) + this.power(Math.max(0, moment - 0.07), from, to) + this.power(Math.max(0, moment - 0.14), from, to)) / 3
    const wide = pen.width > pen.height * 1.5
    const radius = wide ? Math.min(pen.width * 0.25, pen.height * 0.8) : Math.min(pen.width * 0.5, pen.height * 0.38)
    const spots: readonly Point[] = wide ? [pen.at(0.27, 0.9), pen.at(0.73, 0.9)] : [pen.at(0.5, 0.46), pen.at(0.5, 0.94)]
    this.needle(pen, spots[0][0], spots[0][1], radius, settle(0, 0.35), 'LOW')
    this.needle(pen, spots[1][0], spots[1][1], radius, settle(0.35, 1), 'HIGH')
  }
}
