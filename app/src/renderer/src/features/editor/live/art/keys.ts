import { dividedEnd } from '../noteGap'
import type { Drawing, Point, Stage } from './stage'
import { chance, clamp, mix, noteName, pitchClass, smooth, type Track } from './track'

const TURN = Math.PI * 2
const BLACK = new Set([1, 3, 6, 8, 10])

export function ledger(track: Track): Drawing {
  const window = 6
  return (s, t) => {
    const now = s.width * 0.68
    const x = (at: number) => now + (at - t) / window * now
    const y = (midi: number) => mix(s.height * 0.86, s.height * 0.12, track.height(midi))
    for (let bar = Math.ceil(track.bar(t - window)); bar < track.bar(t + window * 0.5); bar++) {
      const at = x(track.timeOfBar(bar))
      s.line([at, s.height * 0.03], [at, s.height * 0.97], -1, 0.3, 0.7)
      if (bar >= 0) s.label(at + s.unit * 2, s.height * 0.04, String(bar + 1))
    }
    for (const [start, end, midi] of track.within(t - window * 1.05, t + window * 0.47)) {
      const full = s.unit * clamp(3 + 13 * Math.sqrt(end - start) * (1.25 - track.height(midi) * 0.7), 2, 14)
      const [cx, cy] = [x(start), y(midi)]
      if (start > t) { s.ring(cx, cy, full * 0.8, -1, 0.24, 0.6); continue }
      const age = t - start
      const radius = full * (1 - Math.exp(-age * 9)) * (1 + 0.16 * Math.exp(-age * 5) * Math.sin(age * 22))
      const place = pitchClass(midi) / 11
      const fade = 1 - smooth((age - window * 0.55) / (window * 0.45))
      for (let bubble = 0; bubble < 9; bubble++) {
        const seed = start * 31 + bubble + midi
        const angle = chance(seed) * TURN
        const far = radius * (1.1 + 0.6 * chance(seed + 2)) + age * s.unit * chance(seed + 5)
        const size = s.unit * (0.4 + 1.8 * chance(seed + 8) ** 3)
        s.disc(cx + Math.cos(angle) * far, cy + Math.sin(angle) * far, size, bubble % 3 ? place : -1, 0.85 * fade)
      }
      s.disc(cx, cy, Math.max(0.1, radius), place, fade)
      if (full > s.unit * 8) s.ring(cx, cy, radius * 0.6, s.hollow, 0.6 * fade, 0.45)
    }
    const beads = 22
    for (let bead = 0; bead < beads; bead++) {
      const place = (bead + 0.5) / beads
      const level = track.level(t, place)
      const cy = mix(s.height * 0.95, s.height * 0.05, place)
      s.disc(now, cy, s.unit * (0.6 + 3.2 * level), place)
      s.ring(now, cy, s.unit * 4, -1, 0.4, 0.4)
    }
  }
}

function grain(s: Stage, [x, y]: Point, [wide, tall]: Point, seed: number, alpha: number): void {
  s.bar(x, y, wide, tall, -1, alpha * 0.8)
  for (let dot = 0; dot < (s.roomy ? 90 : 34); dot++) {
    const side = Math.floor(chance(dot + seed) * 4)
    const [along, off] = [chance(dot * 2 + seed), (chance(dot * 3 + seed) ** 2) * s.unit * 6]
    const px = side < 2 ? x + along * wide : side === 2 ? x - off : x + wide + off
    const py = side < 2 ? (side === 0 ? y - off : y + tall + off) : y + along * tall
    s.bar(px, py, s.unit * 0.9, s.unit * 0.9, -1, alpha * 0.75)
  }
}

export function monotype(track: Track): Drawing {
  const window = 5
  const low = Math.floor(track.low)
  const count = Math.max(8, Math.ceil(track.high) - low)
  return (s, t) => {
    const [edge, tall] = [s.width * 0.24, s.height * 0.94 / count]
    const y = (midi: number) => s.height * 0.97 - (midi - low + 0.5) * tall
    const x = (at: number) => edge + (t - at) / window * (s.width - edge)
    const sounding = new Set(track.sounding(t).map(([, , midi]) => Math.round(midi)))
    for (const tone of track.within(t - window, t)) {
      const [start, end, midi] = tone
      const [x1, row] = [x(start), y(midi)]
      const x0 = -dividedEnd(-x1, -x(Math.min(end, t)), -x(track.repeat(tone)), s.noteGap, s.unit)
      const fade = clamp(1.15 - (t - start) / window)
      const smear = s.g.createLinearGradient(edge, 0, x1, 0)
      smear.addColorStop(0, s.color(-1, 0.14 * fade)); smear.addColorStop(1, s.color(-1, 0))
      s.g.fillStyle = smear
      s.g.fillRect(edge, row - tall * 0.4, x1 - edge, tall * 0.8)
      if (end - start < 0.32) {
        const drop = s.unit * (1.6 + 5 * (end - start))
        s.disc(x1, row, drop, -1, fade)
        s.ring(x1, row, drop + s.unit * 2.2, -1, 0.6 * fade, 0.6)
        s.ring(x1, row, drop + s.unit * 4.4, -1, 0.25 * fade, 0.5)
        continue
      }
      const points: Point[] = []
      const steps = 24
      for (let step = 0; step <= steps; step++) {
        const part = step / steps
        points.push([mix(x0, x1, part), row - s.unit * (0.7 + 2.3 * Math.abs(Math.sin(part * (end - start) * 9))) * (part < 0.02 || part > 0.98 ? 0.2 : 1)])
      }
      for (let step = steps; step >= 0; step--) points.push([points[step][0], row * 2 - points[step][1]])
      s.trace(points, true)
      s.fill(-1, 0.95 * fade)
    }
    const keys = Math.min(count, s.roomy ? 13 : 9)
    const deep = s.height * 0.94 / keys
    for (let index = 0; index < keys; index++) {
      const on = [...sounding].some((midi) => Math.floor((midi - low) / count * keys) === index)
      const back = index % 2 === 0
      const [left, wide] = [s.width * (back ? 0.01 : 0.125), s.width * (back ? 0.115 : 0.085)]
      const top = s.height * 0.97 - (index + 1) * deep
      grain(s, [left, top - (back ? deep * 0.2 : -deep * 0.08)], [wide, deep * (back ? 1.25 : 0.84)], index * 7, on ? 1 : back ? 0.42 : 0.2)
    }
    for (const midi of sounding) {
      s.disc(edge, y(midi), s.unit * 2, s.accent)
      s.label(edge + s.unit * 5, y(midi) - s.unit * 7, noteName(midi), 'left', 0.9)
    }
    s.line([edge, s.height * 0.03], [edge, s.height * 0.97], -1, 0.5, 0.7)
  }
}

export function keys(track: Track): Drawing {
  const octaves = Math.max(5, Math.ceil((track.high - track.low) / 12) + 1)
  const low = Math.round(((track.low + track.high) / 2 - octaves * 6) / 12) * 12
  const all = Array.from({ length: octaves * 12 + 1 }, (_, index) => low + index)
  const whites = all.filter((midi) => !BLACK.has(pitchClass(midi)))
  return (s, t) => {
    const { g } = s
    const long = Math.hypot(s.width, s.height * 0.5)
    const seen = s.roomy ? 24 : 14
    const middle = whites.length <= seen ? whites.length / 2 : mix(seen / 2, whites.length - seen / 2, clamp(track.height([0, 0.25, 0.5, 0.75, 1].reduce((sum, back) => sum + track.top(t - back), 0) / 5)))
    const wide = long / seen
    const tall = Math.min(s.height * 0.5, wide * 6)
    const x = (white: number) => (white - middle) * wide
    const lit = (midi: number): number => track.within(t - 0.5, t).reduce((most, [start, end, found]) => Math.round(found) === midi && start <= t ? Math.max(most, end > t ? 1 : 1 - (t - end) / 0.5) : most, 0)
    const key = (left: number, width: number, midi: number, dark: boolean): void => {
      if (Math.abs(left) > long * 0.6) return
      const on = lit(midi)
      const height = dark ? tall * 0.62 : tall
      g.fillStyle = s.shade(dark ? 'black' : 'white')
      g.fillRect(left, -tall / 2, width, height)
      if (on > 0) s.bar(left, -tall / 2, width, height, track.height(midi) < 0.36 ? 0.33 : s.accent, on * (dark ? 1 : 0.85))
      if (dark && on < 0.5) { g.fillStyle = s.shade('gleam'); g.fillRect(left + width * 0.18, -tall / 2, width * 0.64, height * 0.9) }
      if (!dark) { g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(left, tall / 2 - s.unit * (on > 0.5 ? 0.8 : 2), width, s.unit * (on > 0.5 ? 0.8 : 2)) }
    }
    g.save()
    g.translate(s.x, s.y)
    g.rotate(-0.27)
    whites.forEach((midi, index) => { key(x(index) + s.unit * 0.25, wide - s.unit * 0.5, midi, false) })
    whites.forEach((midi, index) => { if (BLACK.has(pitchClass(midi + 1))) key(x(index + 1) - wide * 0.29, wide * 0.58, midi + 1, true) })
    g.restore()
  }
}
