import { INK, LABEL, SUNG, TEAL, UPCOMING } from '../palette'
import type { Pen, Segment } from './pen'
import { BEATS, chance, mix, Variation } from './sense'

const TURN = Math.PI * 2

export class Ripple extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const beat = this.beat(moment)
    const reach = Math.hypot(pen.width, pen.height) * 0.55
    for (let back = 0; back < 7; back++) {
      const number = Math.floor(beat) - back
      if (number < 0) break
      const age = (beat - number) / 7
      const first = number % BEATS === 0
      pen.circle(pen.x, pen.y, reach * age ** 0.8, first ? SUNG : TEAL, first ? 3 : 1.5, 1 - age)
    }
    pen.dot(pen.x, pen.y, pen.side * (0.04 + 0.05 * this.pulse(moment)), SUNG)
    if (pen.roomy) pen.label(pen.left + pen.width - 12, pen.top + 16, `${Math.floor(beat) % BEATS + 1}/${BEATS}`, { anchor: 'right', paints: INK })
  }
}

export class StepGrid extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const steps = pen.width > 300 ? 32 : pen.roomy ? 16 : 8
    const rows = [[0, 0.15], [0.15, 0.35], [0.35, 0.55], [0.55, 0.78], [0.78, 1]] as const
    const beat = this.beat(moment)
    const perBeat = 4
    const now = Math.floor(beat * perBeat) % steps
    const gap = 60 / this.beats.bpm / perBeat
    const [stepX, stepY] = [pen.width * 0.92 / steps, pen.height * 0.8 / rows.length]
    const size = Math.min(stepX, stepY) * 0.72
    rows.forEach(([from, to], row) => {
      for (let step = 0; step < steps; step++) {
        const x = pen.left + pen.width * 0.04 + (step + 0.5) * stepX
        const y = pen.top + pen.height * 0.9 - (row + 0.5) * stepY
        const past = now - step
        const back = (past + steps) % steps
        const at = moment - (back + beat * perBeat % 1) * gap
        const value = at >= 0 ? this.power(at, from, to) : 0
        pen.bar(x - size / 2, y - size / 2, size, size, LABEL, step % perBeat === 0 ? 0.25 : 0.12)
        if (value > 0.12) pen.bar(x - size / 2, y - size / 2, size, size, past === 0 ? INK : past > 0 ? SUNG : TEAL, (0.2 + value) * (past >= 0 ? 1 : 0.45))
      }
    })
    pen.bar(pen.left + pen.width * 0.04 + now * stepX, pen.top + pen.height * 0.94, stepX - 1, 3, SUNG)
  }
}

export class Pendulum extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const beat = this.beat(moment)
    const swing = (at: number) => Math.cos(at * Math.PI) * 0.62 + Math.PI / 2
    const [x, y, length] = [pen.x, pen.top + pen.height * 0.08, Math.min(pen.height * 0.76, pen.width * 0.72)]
    pen.arc(x, y, length, Math.PI / 2 - 0.62, Math.PI / 2 + 0.62, LABEL, 1, 0.7)
    for (let trail = 7; trail >= 0; trail--) {
      const angle = swing(Math.max(0, beat - trail * 0.05))
      const [tipX, tipY] = [x + Math.cos(angle) * length, y + Math.sin(angle) * length]
      if (trail === 0) pen.line([[x, y], [tipX, tipY]], INK, 2)
      pen.dot(tipX, tipY, pen.side * 0.055 * (1 - trail * 0.07), SUNG, trail === 0 ? 1 : 0.28 - trail * 0.03)
    }
    pen.dot(x, y, 3, INK)
    for (let index = 0; index < BEATS; index++) {
      const on = Math.floor(beat) % BEATS === index
      pen.dot(pen.x + (index - 1.5) * pen.width * 0.12, pen.top + pen.height * 0.94, on ? 4 : 2.5, on ? SUNG : LABEL)
    }
  }
}

export class Moons extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const beat = this.beat(moment)
    const paths = [[1, 0.13, 0.35], [2, 0.21, 0.02], [4, 0.29, 0.2], [8, 0.37, 0.5], [16, 0.45, 0.75]] as const
    pen.dot(pen.x, pen.y, pen.side * (0.045 + 0.03 * this.pulse(moment)), SUNG)
    paths.forEach(([length, share, from], index) => {
      const radius = pen.side * share
      const angle = beat / length * TURN - Math.PI / 2
      pen.circle(pen.x, pen.y, radius, LABEL, 1, 0.35)
      pen.arc(pen.x, pen.y, radius, angle - Math.min(1.6, beat / length * TURN), angle, UPCOMING, 1.5)
      const power = this.power(moment, from, from + 0.2)
      pen.dot(pen.x + Math.cos(angle) * radius, pen.y + Math.sin(angle) * radius, pen.side * (0.014 + 0.026 * power), index % 2 ? TEAL : SUNG)
    })
    const ticks: Segment[] = []
    for (let tick = 0; tick < BEATS; tick++) {
      const angle = tick / BEATS * TURN - Math.PI / 2
      ticks.push([pen.x + Math.cos(angle) * pen.side * 0.47, pen.y + Math.sin(angle) * pen.side * 0.47, pen.x + Math.cos(angle) * pen.side * 0.49, pen.y + Math.sin(angle) * pen.side * 0.49])
    }
    pen.segments(ticks, INK, 1.5)
  }
}

export class Sparks extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const beat = this.beat(moment)
    const life = 3
    for (let back = 0; back < life; back++) {
      const number = Math.floor(beat) - back
      if (number < 0) break
      const age = (beat - number) / life
      const strong = number % BEATS === 0
      const [x, y] = pen.at(mix(0.25, 0.75, chance(number)), mix(0.28, 0.6, chance(number, 1)))
      const lines: Segment[] = []
      for (let spark = 0; spark < (strong ? 34 : 18); spark++) {
        const angle = chance(number, spark + 2) * TURN
        const speed = pen.side * mix(0.15, strong ? 0.55 : 0.34, chance(number, spark + 90))
        const fly = (at: number) => {
          const way = speed * (1 - (1 - at) ** 2.5)
          return [x + Math.cos(angle) * way, y + Math.sin(angle) * way + pen.side * 0.22 * at * at] as const
        }
        const [head, tail] = [fly(age), fly(Math.max(0, age - 0.07))]
        lines.push([tail[0], tail[1], head[0], head[1]])
      }
      pen.segments(lines, strong ? SUNG : TEAL, strong ? 3 : 2, 1 - age)
    }
  }
}
