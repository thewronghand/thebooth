import type { Drawing, Point, Stage } from './stage'
import { chance, clamp, mix, noise, noteName, pitchClass, smooth, type Track } from './track'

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
      s.line(at, s.height * 0.03, at, s.height * 0.97, -1, 0.3, 0.7)
      s.label(at + s.unit * 2, s.height * 0.04, String(bar + 1))
    }
    for (const [start, end, midi] of track.within(t - window * 1.05, t + window * 0.47)) {
      const full = s.unit * clamp(3 + 13 * Math.sqrt(end - start) * (1.25 - track.height(midi) * 0.7), 3, 17)
      const [cx, cy] = [x(start), y(midi)]
      if (start > t) { s.ring(cx, cy, full * 0.8, -1, 0.24, 0.6); continue }
      const age = t - start
      const radius = full * (1 - Math.exp(-age * 9)) * (1 + 0.16 * Math.exp(-age * 5) * Math.sin(age * 22))
      const place = pitchClass(midi) / 11
      const fade = 1 - smooth((age - window * 0.55) / (window * 0.45))
      for (let bubble = 0; bubble < 15; bubble++) {
        const seed = start * 31 + bubble + midi
        const angle = chance(seed) * TURN
        const far = radius * (1.02 + 0.55 * chance(seed + 2)) + age * s.unit * chance(seed + 5)
        const size = s.unit * (0.4 + 2.1 * chance(seed + 8) ** 2)
        const [bx, by] = [cx + Math.cos(angle) * far, cy + Math.sin(angle) * far]
        if (bubble % 3) s.disc(bx, by, size, clamp(place + 0.2 * (chance(seed) - 0.5)), 0.8 * fade); else s.ring(bx, by, size, -1, 0.5 * fade, 0.5)
      }
      const ink = s.g.createRadialGradient(cx - radius * 0.3, cy - radius * 0.3, 0, cx, cy, radius)
      ink.addColorStop(0, s.color(place, 0.8 * fade)); ink.addColorStop(0.75, s.color(place, 0.95 * fade)); ink.addColorStop(1, s.color(clamp(place + 0.15), fade))
      s.g.beginPath(); s.g.arc(cx, cy, Math.max(0.1, radius), 0, TURN); s.g.fillStyle = ink; s.g.fill()
      s.ring(cx, cy, radius * 0.62, s.hollow, 0.35 * fade, 0.6)
      if (age < 1) s.glow(cx, cy, radius * 3, place, Math.exp(-age * 4))
    }
    const beads = 22
    for (let bead = 0; bead < beads; bead++) {
      const place = (bead + 0.5) / beads
      const level = track.level(t, place)
      const cy = mix(s.height * 0.95, s.height * 0.05, place)
      s.disc(now, cy, s.unit * (1 + 4.4 * level), place, 0.95)
      s.ring(now, cy, s.unit * 4.4, -1, 0.45, 0.5)
    }
  }
}

function grain(s: Stage, x: number, y: number, wide: number, tall: number, seed: number, alpha: number): void {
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
    for (const [start, end, midi] of track.within(t - window, t)) {
      const [x0, x1, row] = [x(Math.min(end, t)), x(start), y(midi)]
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
      grain(s, left, top - (back ? deep * 0.2 : -deep * 0.08), wide, deep * (back ? 1.25 : 0.84), index * 7, on ? 1 : back ? 0.42 : 0.2)
    }
    for (const midi of sounding) {
      s.glow(edge, y(midi), s.unit * 34, track.height(midi) > 0.4 ? 0.2 : 0.95, 0.95)
      s.disc(edge, y(midi), s.unit * 2.2, -1)
      s.label(edge + s.unit * 5, y(midi) - s.unit * 7, noteName(midi), 'left', 0.9)
    }
    s.line(edge, s.height * 0.03, edge, s.height * 0.97, -1, 0.5, 0.7)
  }
}

function person(s: Stage, x: number, y: number, size: number, seed: number, jump: number, step: number): void {
  const { g } = s
  g.save()
  g.translate(x, y - jump * size * 1.7)
  s.g.globalAlpha = 0.35 * (1 - jump * 0.6)
  g.fillStyle = '#000000'
  g.beginPath(); g.ellipse(0, jump * size * 1.7, size * 0.42, size * 0.14, 0, 0, TURN); g.fill()
  g.globalAlpha = 1
  const [shirt, legs] = [chance(seed), chance(seed + 4)]
  const swing = jump > 0.02 ? 0.35 : Math.sin(step) * 0.22
  g.lineCap = 'round'
  g.lineWidth = size * 0.19
  g.strokeStyle = s.color(legs * 0.5, 1)
  g.beginPath(); g.moveTo(0, -size * 0.62); g.lineTo(-size * swing, -size * 0.04); g.moveTo(0, -size * 0.62); g.lineTo(size * swing, -size * 0.04); g.stroke()
  g.lineWidth = size * 0.15
  g.strokeStyle = s.color(shirt)
  const arm = jump > 0.02 ? -0.55 : 0.3
  g.beginPath(); g.moveTo(0, -size * 1.1); g.lineTo(-size * 0.4, -size * (1 - arm * 0.7)); g.moveTo(0, -size * 1.1); g.lineTo(size * 0.4, -size * (1 - arm * 0.7)); g.stroke()
  g.fillStyle = s.color(shirt)
  g.beginPath(); g.roundRect(-size * 0.22, -size * 1.22, size * 0.44, size * 0.66, size * 0.12); g.fill()
  g.fillStyle = ['#f3c9a5', '#c98d62', '#8a5a3c', '#ffdfc4'][Math.floor(chance(seed + 8) * 4)]
  g.beginPath(); g.arc(0, -size * 1.42, size * 0.2, 0, TURN); g.fill()
  g.fillStyle = ['#241a16', '#5b3a22', '#0f1016', '#a8653a'][Math.floor(chance(seed + 12) * 4)]
  g.beginPath(); g.arc(0, -size * 1.46, size * 0.21, Math.PI, 0); g.fill()
  g.restore()
}

export function crowd(track: Track): Drawing {
  const low = Math.floor((track.low + 1) / 12) * 12
  const all = Array.from({ length: Math.ceil((track.high - low) / 12) * 12 + 1 }, (_, index) => low + index)
  const whites = all.filter((midi) => !BLACK.has(pitchClass(midi)))
  return (s, t) => {
    const { g } = s
    const seen = s.roomy ? 17 : 10
    const middle = mix(seen / 2, Math.max(seen / 2, whites.length - seen / 2), clamp(track.height([0, 0.25, 0.5, 0.75, 1].reduce((sum, back) => sum + track.top(t - back), 0) / 5)))
    const long = Math.hypot(s.width, s.height * 0.4)
    const wide = long / seen
    const tall = Math.min(s.height * 0.46, wide * 5.2)
    g.save()
    g.translate(s.x, s.y)
    g.rotate(-0.27)
    const x = (white: number) => (white - middle) * wide
    const held = new Map(track.sounding(t).map((tone) => [Math.round(tone[2]), tone] as const))
    const strip = (left: number, top: number, width: number, height: number, midi: number, dark: boolean): void => {
      const on = held.has(midi)
      const down = on ? s.unit * 1.6 : 0
      g.fillStyle = 'rgba(0,0,0,0.5)'
      g.fillRect(left + s.unit, top + s.unit * 3, width, height)
      const face = g.createLinearGradient(0, top, 0, top + height)
      if (on) { face.addColorStop(0, s.color(track.height(midi) * 0.8, 0.9)); face.addColorStop(1, s.color(clamp(track.height(midi) * 0.8 + 0.2))) } else if (dark) { face.addColorStop(0, '#15161b'); face.addColorStop(0.9, '#32343d'); face.addColorStop(1, '#0c0d10') } else { face.addColorStop(0, '#b9b3a6'); face.addColorStop(0.3, '#e9e3d6'); face.addColorStop(1, '#fbf7ec') }
      g.fillStyle = face
      g.beginPath(); g.roundRect(left, top + down, width, height, [0, 0, s.unit * 1.6, s.unit * 1.6]); g.fill()
      if (!dark) { g.fillStyle = 'rgba(70,60,50,0.55)'; g.fillRect(left, top + down + height - s.unit * 1.4, width, s.unit * 1.4) }
    }
    whites.forEach((midi, index) => { if (Math.abs(x(index)) < long * 0.62) strip(x(index) + s.unit * 0.4, -tall / 2, wide - s.unit * 0.8, tall, midi, false) })
    whites.forEach((midi, index) => { if (BLACK.has(pitchClass(midi + 1)) && Math.abs(x(index)) < long * 0.62) strip(x(index + 1) - wide * 0.3, -tall / 2, wide * 0.6, tall * 0.6, midi + 1, true) })
    g.restore()
    const place = (midi: number, down: number): Point => {
      const dark = BLACK.has(pitchClass(midi))
      const white = whites.indexOf(dark ? midi - 1 : midi) + (dark ? 1 : 0.5)
      const [px, py] = [x(white), (dark ? -tall * 0.02 : tall * 0.3) + down]
      return [s.x + px * Math.cos(-0.27) - py * Math.sin(-0.27), s.y + px * Math.sin(-0.27) + py * Math.cos(-0.27)]
    }
    const size = s.unit * (s.roomy ? 11 : 15)
    for (const [midi, [start]] of held) s.glow(...place(midi, 0), size * 3, 0.9, Math.exp(-(t - start) * 3))
    const people: { at: Point; seed: number; jump: number; step: number }[] = []
    for (let one = 0; one < 9; one++) {
      const spot = middle + (chance(one) - 0.5) * seen * 0.95 + 0.8 * noise(t * 0.14 + one * 7, 1)
      const [px, py] = [x(spot), tall * (0.62 + 0.24 * chance(one + 20))]
      const beat = track.beat(t) % 1
      people.push({ at: [s.x + px * Math.cos(-0.27) - py * Math.sin(-0.27), s.y + px * Math.sin(-0.27) + py * Math.cos(-0.27)], seed: one + 60, jump: 0.22 * Math.sin(beat * Math.PI) * track.loud(t), step: t * 5 + one })
    }
    for (const [start, end, midi] of track.within(t - 0.35, t + 0.3)) {
      const [before, after] = [start - t, t - end]
      const jump = before > 0 ? Math.sin((1 - before / 0.3) * Math.PI) : after > 0 ? Math.sin(after / 0.35 * Math.PI) : 0.12 * Math.abs(Math.sin((t - start) * 9))
      people.push({ at: place(Math.round(midi), 0), seed: Math.round(midi) * 3 + Math.floor(start * 10) % 5, jump: Math.max(0, jump), step: 0 })
    }
    people.sort((a, b) => a.at[1] - b.at[1]).forEach(({ at, seed, jump, step }) => { person(s, ...at, size, seed, jump, step) })
  }
}
