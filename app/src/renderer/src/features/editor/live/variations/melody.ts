import { HIGHLIGHT, INK, LABEL, SUNG, TEAL, UPCOMING } from '../palette'
import { NAMES, noteName, pitchClass } from '../scene'
import type { Pen, Point, Segment } from './pen'
import { clamp, ease, mix, Variation } from './sense'

const TURN = Math.PI * 2
const BLACK = [1, 3, 6, 8, 10]

export class SpiralStair extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const [from, to] = [Math.floor(this.low / 12) * 12, Math.ceil((this.high + 1) / 12) * 12]
    const spot = (midi: number): Point => {
      const radius = pen.side * mix(0.14, 0.43, (midi - from) / (to - from))
      const angle = pitchClass(midi) / 12 * TURN - Math.PI / 2
      return [pen.x + Math.cos(angle) * radius, pen.y + Math.sin(angle) * radius]
    }
    const curve: Point[] = []
    for (let step = 0; step <= (to - from) * 4; step++) {
      const midi = from + step / 4
      const radius = pen.side * mix(0.14, 0.43, step / 4 / (to - from))
      const angle = midi % 12 / 12 * TURN - Math.PI / 2
      curve.push([pen.x + Math.cos(angle) * radius, pen.y + Math.sin(angle) * radius])
    }
    pen.line(curve, LABEL, 1, 0.45)
    for (let midi = from; midi < to; midi++) pen.dot(...spot(midi), 1.8, LABEL, 0.8)
    const now = this.latest(moment)
    for (let index = Math.max(0, now - 7); index <= now; index++) {
      const strength = 1 - (now - index) / 8
      if (index > 0) pen.line([spot(this.notes[index - 1].midi), spot(this.notes[index].midi)], TEAL, 1.5, strength * 0.8)
      pen.dot(...spot(this.notes[index].midi), pen.side * (index === now ? 0.035 : 0.018), SUNG, strength)
    }
    const note = this.notes[now]
    if (note) pen.label(pen.x, pen.y, noteName(note.midi), { size: Math.max(12, 20 * pen.unit), paints: INK, bold: true })
  }
}

export class LeapArches extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const [base, wide] = [pen.top + pen.height * 0.84, pen.width * 0.9]
    const spot = (midi: number) => pen.left + pen.width * 0.05 + this.height(midi) * wide
    const ticks: Segment[] = []
    for (let midi = Math.ceil(this.low); midi <= this.high; midi++) ticks.push([spot(midi), base, spot(midi), base + (pitchClass(midi) === 0 ? 9 : 4)])
    pen.segments(ticks, LABEL, 1)
    pen.line([[pen.left + pen.width * 0.05, base], [pen.left + pen.width * 0.95, base]], LABEL, 1)
    const now = this.latest(moment)
    for (let index = Math.max(1, now - 9); index <= now; index++) {
      const [from, to] = [spot(this.notes[index - 1].midi), spot(this.notes[index].midi)]
      const grown = ease((moment - this.notes[index].start) / 0.25)
      const rise = Math.min(pen.height * 0.72, Math.abs(to - from) * 1.6 + pen.height * 0.12)
      const points: Point[] = []
      for (let step = 0; step <= 20; step++) {
        const part = step / 20 * grown
        points.push([mix(from, to, part), base - Math.sin(part * Math.PI) * rise])
      }
      pen.line(points, index === now ? SUNG : index % 2 ? TEAL : UPCOMING, index === now ? 3 : 1.6, 1 - (now - index) / 10)
    }
    const note = this.notes[now]
    if (note) { pen.dot(spot(note.midi), base, 5, SUNG); pen.label(spot(note.midi), base + 17, noteName(note.midi), { paints: INK }) }
  }
}

export class Skyline extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const seconds = Math.max(3, pen.width / 75)
    const [base, now] = [pen.top + pen.height * 0.92, pen.left + pen.width * 0.6]
    const scale = pen.width / seconds
    for (const note of this.notes) {
      const x = now + (note.start - moment) * scale
      if (x > pen.left + pen.width) break
      const width = (note.end - note.start) * scale - 2
      if (x + width < pen.left) continue
      const live = note.start <= moment && moment < note.end
      const sung = moment >= note.start
      const tall = pen.height * mix(0.16, 0.74, this.height(note.midi)) * (sung ? 1 : 0.94)
      pen.bar(x, base - tall, width, tall, live ? SUNG : sung ? UPCOMING : LABEL, live ? 1 : sung ? 0.75 : 0.22)
      if (!sung) continue
      const cell = 7
      for (let row = 0; row < Math.floor(tall / cell) - 1; row++) {
        for (let column = 0; column < Math.floor((width - 3) / cell); column++) {
          if ((row * 7 + column * 3 + Math.round(note.start * 10)) % 4 < 2) pen.bar(x + 4 + column * cell, base - tall + 5 + row * cell, 3, 3, INK, live ? 0.9 : 0.35)
        }
      }
    }
    pen.line([[pen.left, base], [pen.left + pen.width, base]], LABEL, 1)
  }
}

export class NoteRain extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const floor = pen.top + pen.height * 0.82
    const lead = 1.6
    for (const note of this.notes) {
      const wait = note.start - moment
      if (wait > lead) break
      if (wait < -1.4) continue
      const x = pen.left + pen.width * mix(0.1, 0.9, this.height(note.midi))
      if (wait > 0) {
        const y = mix(floor, pen.top, wait / lead)
        pen.line([[x, Math.max(pen.top, y - pen.height * 0.13)], [x, y]], UPCOMING, 2, 1 - wait / lead * 0.6)
        pen.dot(x, y, 3.5, SUNG, 1 - wait / lead * 0.5)
      } else {
        const age = -wait / 1.4
        for (const delay of [0, 0.22]) {
          const grown = age - delay
          if (grown <= 0) continue
          const [wide, points] = [pen.width * 0.17 * ease(grown), [] as Point[]]
          for (let step = 0; step < 24; step++) points.push([x + Math.cos(step / 24 * TURN) * wide, floor + Math.sin(step / 24 * TURN) * wide * 0.28])
          pen.loop(points, delay ? TEAL : SUNG, 1.8, 1 - age)
        }
      }
    }
    pen.grid([[pen.left, floor, pen.left + pen.width, floor]])
  }
}

export class Keyboard extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const from = Math.floor(this.low / 12) * 12
    const octaves = Math.max(1, Math.ceil((this.high + 1 - from) / 12))
    const width = pen.width * 0.94 / (octaves * 7)
    const tall = Math.min(pen.height * 0.42, width * 5)
    const top = pen.top + pen.height * 0.92 - tall
    const left = pen.left + pen.width * 0.03
    const place = (midi: number) => {
      const key = pitchClass(midi)
      const whites = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6][key]
      return { black: BLACK.includes(key), x: left + (Math.floor((midi - from) / 12) * 7 + whites) * width }
    }
    const note = this.sounding(moment)
    for (const pass of [false, true]) {
      for (let midi = from; midi < from + octaves * 12; midi++) {
        const { black, x } = place(midi)
        if (black !== pass) continue
        const on = note?.midi === midi
        if (black) pen.bar(x - width * 0.3, top, width * 0.6, tall * 0.6, on ? SUNG : INK)
        else { if (on) pen.bar(x + 1, top, width - 2, tall, SUNG, 0.85); pen.frame(x, top, width, tall, LABEL) }
      }
    }
    const lead = 2.4
    for (const { start, end, midi } of this.notes) {
      if (start - moment > lead) break
      if (end < moment) continue
      const { black, x } = place(midi)
      const rise = (at: number) => top - 3 - clamp((at - moment) / lead) * (top - pen.top)
      const wide = black ? width * 0.6 : width - 2
      pen.bar(black ? x - width * 0.3 : x + 1, rise(end), wide, rise(start) - rise(end), start <= moment ? SUNG : UPCOMING)
    }
  }
}

export class Harp extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const last = new Map<number, number>()
    for (let index = Math.max(0, this.latest(moment) - 24); index <= this.latest(moment); index++) last.set(pitchClass(this.notes[index].midi), this.notes[index].start)
    const [top, bottom] = [pen.top + pen.height * 0.08, pen.top + pen.height * (pen.roomy ? 0.86 : 0.92)]
    for (let string = 0; string < 12; string++) {
      const x = pen.left + pen.width * (0.08 + 0.84 * string / 11)
      const age = moment - (last.get(string) ?? -99)
      const shake = Math.exp(-age * 2.2)
      if (shake < 0.02) pen.line([[x, top], [x, bottom]], LABEL, 1, 0.55)
      else {
        for (const side of [-1, 1]) {
          const points: Point[] = []
          for (let step = 0; step <= 24; step++) {
            const part = step / 24
            points.push([x + side * Math.sin(part * Math.PI * (1 + string % 3)) * shake * pen.width * 0.032 * Math.cos(age * 26), mix(top, bottom, part)])
          }
          pen.line(points, side > 0 ? SUNG : TEAL, 1.6, 0.35 + shake)
        }
      }
      if (pen.roomy) pen.label(x, pen.top + pen.height * 0.93, NAMES[string], { size: 9, paints: shake > 0.3 ? INK : LABEL })
    }
  }
}

export class PitchCount extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const [done, all] = [new Float64Array(12), new Float64Array(12)]
    for (const { start, end, midi } of this.notes) {
      all[pitchClass(midi)] += end - start
      done[pitchClass(midi)] += Math.max(0, Math.min(moment, end) - start)
    }
    const most = Math.max(...all, 1e-6)
    const note = this.sounding(moment)
    const step = pen.height * 0.92 / 12
    const left = pen.left + pen.width * (pen.roomy ? 0.16 : 0.08)
    const wide = pen.left + pen.width * 0.95 - left
    for (let key = 0; key < 12; key++) {
      const y = pen.top + pen.height * 0.04 + key * step
      const on = note !== null && pitchClass(note.midi) === key
      pen.bar(left, y + step * 0.42, wide, 1, LABEL, 0.3)
      pen.bar(left, y + step * 0.18, wide * all[key] / most, step * 0.5, HIGHLIGHT)
      pen.bar(left, y + step * 0.18, wide * done[key] / most, step * 0.5, on ? SUNG : UPCOMING)
      if (pen.roomy) pen.label(left - 8, y + step * 0.45, NAMES[key], { anchor: 'right', size: 10, paints: on ? INK : LABEL })
    }
  }
}

export class SongMap extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const total = Math.max(1, this.notes.at(-1)?.end ?? 1)
    const rows = Math.max(1, Math.min(6, Math.round(pen.height / pen.width * 5)))
    const length = total / rows
    const [sung, ahead]: [Segment[], Segment[]] = [[], []]
    const tall = pen.height * 0.88 / rows
    const place = (at: number, midi: number): Point => {
      const row = Math.min(rows - 1, Math.floor(at / length))
      return [pen.left + pen.width * (0.04 + 0.92 * (at / length - row)), pen.top + pen.height * 0.06 + tall * (row + 0.85 - this.height(midi) * 0.7)]
    }
    for (const { start, end, midi } of this.notes) {
      const [x0, y] = place(start, midi)
      const x1 = Math.min(pen.left + pen.width * 0.96, x0 + (end - start) / length * pen.width * 0.92)
      ;(start <= moment ? sung : ahead).push([x0, y, x1, y])
    }
    pen.segments(ahead, LABEL, 1.5, 0.55)
    pen.segments(sung, SUNG, 2)
    const at = clamp(moment, 0, total - 1e-3)
    const [x] = place(at, this.low)
    const top = pen.top + pen.height * 0.06 + tall * Math.min(rows - 1, Math.floor(at / length))
    pen.line([[x, top + tall * 0.06], [x, top + tall * 0.94]], INK, 1.5)
  }
}

export class StepDial extends Variation {
  protected draw(pen: Pen, moment: number): void {
    const now = this.latest(moment)
    const change = now > 0 ? this.notes[now].midi - this.notes[now - 1].midi : 0
    const before = now > 1 ? this.notes[now - 1].midi - this.notes[now - 2].midi : 0
    const settled = now >= 0 ? ease((moment - this.notes[now].start) / 0.2) : 1
    const [x, y, radius] = [pen.x, pen.y, pen.side * 0.4]
    const turn = (step: number) => -Math.PI / 2 + clamp(step, -12, 12) / 12 * Math.PI * 0.75
    pen.arc(x, y, radius, turn(-12), turn(12), LABEL, 1.5, 0.7)
    for (let step = -12; step <= 12; step += pen.roomy ? 1 : 3) {
      const [cos, sin] = [Math.cos(turn(step)), Math.sin(turn(step))]
      pen.line([[x + cos * radius * (step % 12 ? 0.92 : 0.84), y + sin * radius * (step % 12 ? 0.92 : 0.84)], [x + cos * radius, y + sin * radius]], LABEL, 1)
    }
    const angle = turn(mix(before, change, settled))
    pen.arc(x, y, radius, Math.min(turn(0), angle), Math.max(turn(0), angle), change < 0 ? TEAL : SUNG, 5)
    pen.line([[x + Math.cos(angle) * radius * 0.45, y + Math.sin(angle) * radius * 0.45], [x + Math.cos(angle) * radius * 1.06, y + Math.sin(angle) * radius * 1.06]], INK, 2)
    pen.label(x, y, String(Math.abs(change)), { size: Math.max(14, 34 * pen.unit), paints: INK, bold: true })
    if (pen.roomy) pen.label(x, y + radius * 0.8, change === 0 ? 'SAME' : change > 0 ? 'UP' : 'DOWN')
  }
}
