import { HIGHLIGHT, INK, LABEL, SUNG, TEAL, UPCOMING } from '../palette'
import { pitchClass } from '../scene'
import { PAPER, type Pen, type Point, type Segment } from './pen'
import { chance, clamp, ease, mix, Variation } from './sense'

const TURN = Math.PI * 2

export class Petals extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const places = pen.width > 300 ? 12 : pen.roomy ? 7 : 3
    const now = this.latest(moment)
    const ground = pen.top + pen.height * 0.97
    for (let index = Math.max(0, now - places + 1); index <= now; index++) {
      const note = this.notes[index]
      const grown = ease((moment - note.start) / 0.6)
      const strength = clamp((places - (now - index)) / 2)
      const sway = Math.sin(moment * 1.3 + index) * pen.side * 0.015
      const x = pen.left + pen.width * (index % places + 0.5) / places + sway * grown
      const y = mix(ground, pen.top + pen.height * mix(0.72, 0.2, this.height(note.midi)), grown)
      const root = pen.left + pen.width * (index % places + 0.5 + (chance(index) - 0.5) * 0.5) / places
      const stem: Point[] = []
      for (let step = 0; step <= 10; step++) stem.push([mix(root, x, (step / 10) ** 2), mix(ground, y, step / 10)])
      pen.line(stem, TEAL, 1.5, strength * 0.8)
      const petals = 5 + pitchClass(note.midi) % 4
      const size = pen.side * (0.05 + 0.05 * clamp(note.end - note.start)) * grown
      const paints = index === now ? SUNG : pitchClass(note.midi) % 2 ? UPCOMING : TEAL
      for (let petal = 0; petal < petals; petal++) {
        const angle = petal / petals * TURN + index + moment * 0.15
        const points: Point[] = []
        for (let step = 0; step < 14; step++) {
          const part = step / 14 * TURN
          const [along, aside] = [size * (0.95 - 0.75 * Math.cos(part)), size * 0.42 * Math.sin(part)]
          points.push([x + Math.cos(angle) * along - Math.sin(angle) * aside, y + Math.sin(angle) * along + Math.cos(angle) * aside])
        }
        pen.area(points, paints, strength * 0.3)
        pen.loop(points, paints, 1.4, strength)
      }
      pen.dot(x, y, size * 0.32, INK, strength)
    }
  }
}

export class TerrainGrid extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const [rows, columns, slot] = [14, 28, 0.16]
    const drift = moment / slot % 1
    const horizon = pen.top + pen.height * 0.3
    let before: Point[] | null = null
    for (let row = 0; row < rows; row++) {
      const near = (row + drift) / rows
      const depth = near ** 1.8
      const past = Math.max(0, (Math.floor(moment / slot) - row) * slot)
      const points: Point[] = []
      for (let column = 0; column <= columns; column++) {
        const across = column / columns * 2 - 1
        const rise = this.bands.curve(past, Math.abs(across)) * pen.height * mix(0.1, 0.3, depth)
        points.push([pen.x + across * pen.width * mix(0.4, 0.85, depth), mix(horizon, pen.top + pen.height * 1.05, depth) - rise])
      }
      pen.area([...points, [pen.left + pen.width * 1.5, pen.top + pen.height * 1.2], [pen.left - pen.width * 0.5, pen.top + pen.height * 1.2]], PAPER)
      if (before) {
        const last = before
        pen.segments(points.filter((_, index) => index % 2 === 0).map(([x, y], index): Segment => [last[index * 2][0], last[index * 2][1], x, y]), TEAL, 1, 0.3 + 0.4 * near)
      }
      pen.line(points, row < 3 ? SUNG : UPCOMING, 1.4, clamp(0.4 + near))
      before = points
    }
  }
}

export class Windfield extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const step = Math.max(12, pen.side / 12)
    const [columns, rows] = [Math.floor(pen.width / step), Math.floor(pen.height / step)]
    const note = this.notes[this.latest(moment)]
    const pull = note ? pen.at(0.5, mix(0.85, 0.15, this.height(note.midi))) : pen.at(0.5, 0.5)
    const [strong, soft]: [Segment[], Segment[]] = [[], []]
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const x = pen.left + (pen.width - (columns - 1) * step) / 2 + column * step
        const y = pen.top + (pen.height - (rows - 1) * step) / 2 + row * step
        const value = this.bands.curve(moment, clamp(1 - row / Math.max(1, rows - 1)))
        const angle = Math.atan2(pull[1] - y, pull[0] - x) + Math.PI / 2 + Math.sin(moment * 0.8 + column * 0.35) * 0.5
        const half = step * (0.14 + 0.36 * value)
        ;(value > 0.5 ? strong : soft).push([x - Math.cos(angle) * half, y - Math.sin(angle) * half, x + Math.cos(angle) * half, y + Math.sin(angle) * half])
      }
    }
    pen.segments(soft, TEAL, 1.3)
    pen.segments(strong, SUNG, 2)
    pen.dot(...pull, 3.5, INK)
  }
}

export class ContourMap extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const columns = Math.min(56, Math.round(pen.width / 8))
    const rows = Math.min(30, Math.round(pen.height / 8))
    const hills = [0, 1, 2, 3, 4, 5].map((hill) => ({
      x: 0.5 + 0.4 * Math.sin(hill * 2.4 + moment * 0.13), y: 0.5 + 0.36 * Math.cos(hill * 1.7 + moment * 0.1),
      tall: 0.25 + 0.9 * (this.power(moment, hill / 6, (hill + 1) / 6) + this.power(Math.max(0, moment - 0.1), hill / 6, (hill + 1) / 6)) / 2
    }))
    const aspect = pen.width / pen.height
    const field = Array.from({ length: rows + 1 }, (_, row) => Array.from({ length: columns + 1 }, (__, column) =>
      hills.reduce((sum, { x, y, tall }) => sum + tall * Math.exp(-(((column / columns - x) * aspect) ** 2 + (row / rows - y) ** 2) * 14), 0)))
    const spot = (column: number, row: number): Point => pen.at(column / columns, row / rows)
    for (let level = 0; level < 7; level++) {
      const height = 0.14 + level * 0.14
      const lines: Segment[] = []
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const corners = [[column, row], [column + 1, row], [column + 1, row + 1], [column, row + 1]] as const
          const cuts: Point[] = []
          corners.forEach(([x0, y0], index) => {
            const [x1, y1] = corners[(index + 1) % 4]
            const [from, to] = [field[y0][x0], field[y1][x1]]
            if ((from > height) !== (to > height)) cuts.push(spot(mix(x0, x1, (height - from) / (to - from)), mix(y0, y1, (height - from) / (to - from))))
          })
          for (let cut = 0; cut + 1 < cuts.length; cut += 2) lines.push([...cuts[cut], ...cuts[cut + 1]])
        }
      }
      pen.segments(lines, level > 3 ? SUNG : TEAL, level % 3 === 0 ? 1.8 : 1, 0.45 + level * 0.08)
    }
  }
}

export class DotScreen extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const step = Math.max(9, pen.side / 17)
    const [columns, rows] = [Math.floor(pen.width / step), Math.floor(pen.height / step)]
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const x = pen.left + (pen.width - (columns - 1) * step) / 2 + column * step
        const y = pen.top + (pen.height - (rows - 1) * step) / 2 + row * step
        const away = Math.hypot(x - pen.x, y - pen.y) / (pen.side * 0.62)
        const value = this.power(Math.max(0, moment - away * 0.5), 0, 0.5) ** 1.6 * 1.9 * (1.1 - away * 0.7)
        pen.dot(x, y, step * clamp(0.09 + value * 0.42, 0.09, 0.5), value > 0.55 ? SUNG : value > 0.25 ? UPCOMING : LABEL)
      }
    }
  }
}

export class Tunnel extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const beat = this.beat(moment)
    const count = 9
    const drift = beat % 1
    const corner = (depth: number, index: number): Point => {
      const angle = index / 6 * TURN + depth * 0.7 + moment * 0.12
      const reach = Math.hypot(pen.width, pen.height) * 0.62 * depth ** 1.7
      return [pen.x + Math.cos(angle) * reach, pen.y + Math.sin(angle) * reach]
    }
    for (let layer = 0; layer < count; layer++) {
      const depth = (layer + drift) / count
      const number = Math.floor(beat) - layer
      const value = this.power(Math.max(0, moment - depth * 1.2), 0, 0.4)
      pen.loop([0, 1, 2, 3, 4, 5].map((index) => corner(depth, index)), number % 4 === 0 ? SUNG : UPCOMING, 1 + 3 * value * depth, clamp(depth * 1.6))
      if (layer > 0) pen.segments([0, 1, 2, 3, 4, 5].map((index): Segment => [...corner(depth, index), ...corner(depth - 1 / count, index)]), TEAL, 1, depth * 0.6)
    }
  }
}

export class Branches extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const levels = pen.roomy ? 7 : 6
    const paths: Segment[][] = Array.from({ length: levels }, () => [])
    const tips: Point[] = []
    const bass = this.power(moment, 0, 0.3)
    const grow = (x: number, y: number, angle: number, length: number, level: number, seed: number): void => {
      const sway = Math.sin(moment * 1.1 + level + seed) * 0.03 * level
      const [endX, endY] = [x + Math.cos(angle + sway) * length, y + Math.sin(angle + sway) * length]
      paths[level].push([x, y, endX, endY])
      if (level === levels - 1) { tips.push([endX, endY]); return }
      const spread = mix(0.32, 0.55, chance(seed, level)) + bass * 0.16
      grow(endX, endY, angle - spread, length * mix(0.68, 0.82, chance(seed, 7)), level + 1, seed * 2)
      grow(endX, endY, angle + spread, length * mix(0.68, 0.82, chance(seed, 8)), level + 1, seed * 2 + 1)
    }
    grow(pen.x, pen.top + pen.height * 0.96, -Math.PI / 2, pen.height * 0.23, 0, 1)
    paths.forEach((lines, level) => pen.segments(lines, level < 3 ? LABEL : TEAL, Math.max(1, 5 - level), 0.9))
    tips.forEach(([x, y], index) => {
      const value = this.bands.curve(moment, index / (tips.length - 1))
      if (value > 0.05) pen.dot(x, y, pen.side * (0.006 + 0.022 * value), value > 0.5 ? SUNG : UPCOMING, 0.4 + value)
    })
  }
}

export class Ribbons extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const [count, points] = [6, 44]
    for (let ribbon = 0; ribbon < count; ribbon++) {
      const [upper, lower]: [Point[], Point[]] = [[], []]
      for (let point = 0; point <= points; point++) {
        const across = point / points
        const past = Math.max(0, moment - (1 - across) * 2.2)
        const value = (this.power(past, ribbon / count, (ribbon + 1) / count) + this.power(Math.max(0, past - 0.07), ribbon / count, (ribbon + 1) / count)) / 2
        const x = pen.left + pen.width * across
        const y = pen.top + pen.height * (0.5 + 0.28 * Math.sin(across * 4 + ribbon * 1.05 + moment * 0.5) * Math.sin(across * 2 + 0.4 + ribbon * 0.3))
        const half = pen.height * (0.006 + 0.07 * value)
        upper.push([x, y - half])
        lower.push([x, y + half])
      }
      pen.area([...upper, ...lower.reverse()], ribbon % 3 === 0 ? SUNG : ribbon % 3 === 1 ? TEAL : UPCOMING, 0.55)
      pen.line(upper, ribbon % 3 === 0 ? SUNG : TEAL, 1)
    }
  }
}

export class Pebble extends Variation {
  protected draw(pen: Pen, moment: number): void {
    for (let layer = 6; layer >= 0; layer--) {
      const past = Math.max(0, moment - layer * 0.07)
      const points: Point[] = []
      for (let step = 0; step < 72; step++) {
        const angle = step / 72 * TURN
        let radius = 0.2 + 0.035 * layer
        for (let wave = 1; wave <= 5; wave++) radius += 0.07 * this.bands.curve(past, wave / 6) * Math.sin(angle * (wave + 1) + past * (wave % 2 ? 0.9 : -0.7) + wave)
        points.push([pen.x + Math.cos(angle) * radius * pen.side, pen.y + Math.sin(angle) * radius * pen.side])
      }
      if (layer === 0) pen.area(points, HIGHLIGHT, 1)
      pen.loop(points, layer === 0 ? SUNG : TEAL, layer === 0 ? 2.5 : 1.2, 1 - layer * 0.12)
    }
  }
}

export class Bubbles extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const life = 3.2
    for (let index = this.latest(moment); index >= 0; index--) {
      const note = this.notes[index]
      const age = (moment - note.start) / life
      if (age > 1) break
      for (let bubble = 0; bubble < 3; bubble++) {
        const late = age - bubble * 0.07
        if (late <= 0) continue
        const x = pen.left + pen.width * mix(0.12, 0.88, this.height(note.midi)) + Math.sin(late * 9 + index + bubble) * pen.side * 0.03 + (chance(index, bubble) - 0.5) * pen.side * 0.12
        const y = pen.top + pen.height * (1 - late * 1.1)
        const radius = pen.side * (0.02 + 0.06 * clamp(note.end - note.start)) * (1 - bubble * 0.28) * ease(late * 4)
        pen.circle(x, y, radius, bubble ? TEAL : SUNG, 1.6, 1 - late * 0.8)
        pen.arc(x, y, radius * 0.6, Math.PI * 1.1, Math.PI * 1.5, INK, 1.2, 0.7 - late * 0.6)
      }
    }
  }
}

export class Woven extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const threads = pen.width > 300 ? 26 : 14
    const rows = Math.max(6, Math.round(threads * pen.height / pen.width))
    const [stepX, stepY] = [pen.width / threads, pen.height / rows]
    const slot = 0.12
    const now = Math.floor(moment / slot)
    for (let row = 0; row < rows; row++) {
      const past = Math.max(0, (now - row) * slot)
      const y = pen.top + (row + moment / slot % 1) * stepY
      for (let thread = 0; thread < threads; thread++) {
        const value = this.bands.curve(past, thread / (threads - 1))
        const over = (thread + now - row) % 2 === 0
        const x = pen.left + thread * stepX
        if (over) pen.bar(x + stepX * 0.18, y - stepY * 0.1, stepX * 0.64, stepY * 1.2, value > 0.5 ? SUNG : UPCOMING, 0.18 + value)
        else pen.bar(x - stepX * 0.1, y + stepY * 0.2, stepX * 1.2, stepY * 0.6, TEAL, 0.15 + value * 0.8)
      }
    }
  }
}
