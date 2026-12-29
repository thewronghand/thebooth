import type { Drawing, Point, Stage } from './stage'
import { BEATS, clamp, mix, noise, noteName, pitchClass, smooth, type Track } from './track'

const TURN = Math.PI * 2

export function stringArt(track: Track): Drawing {
  const pins = 72
  const { notes } = track.data
  return (s, t) => {
    const radius = s.side * 0.44
    const pin = (index: number): Point => {
      const angle = index / pins * TURN - Math.PI / 2
      return [s.x + Math.cos(angle) * radius, s.y + Math.sin(angle) * radius]
    }
    const now = track.latest(t)
    const first = Math.max(0, now - 170)
    s.g.lineCap = 'round'
    s.add(() => {
      for (let index = first; index <= now; index++) {
        const [start, , midi] = notes[index]
        const age = now - index
        const from = Math.round(track.height(midi) * pins * 0.62 + track.bar(start) * 1.5)
        const reach = Math.round(pins * (0.27 + 0.16 * Math.sin(track.bar(start) * 0.7)))
        const drawn = smooth((t - start) / 0.18)
        for (let thread = 0; thread < 4; thread++) {
          const [a, b] = [pin(from + thread * 2), pin(from + reach + thread * 3)]
          const strength = 0.2 + 0.7 * Math.exp(-(t - start) * 2.2)
          s.line(a, [mix(a[0], b[0], drawn), mix(a[1], b[1], drawn)], clamp(pitchClass(midi) / 11 * 0.7 + thread * 0.06), strength * (1 - age / 200), 0.55)
        }
      }
    })
    for (let index = 0; index < pins; index++) s.disc(...pin(index), s.unit * 0.8, -1, 0.7)
    s.ring(s.x, s.y, radius + s.unit * 3, -1, 0.18, 0.6)
    const last = notes[now]
    if (!last) return
    const spot = pin(Math.round(track.height(last[2]) * pins * 0.62 + track.bar(last[0]) * 1.5))
    s.glow(...spot, s.unit * 12, pitchClass(last[2]) / 11 * 0.7, Math.exp(-(t - last[0]) * 3))
  }
}

const PRINT_GAP = 0.22

export function ridgePrint(track: Track): Drawing {
  return (s, t) => {
    const rows = s.roomy ? 44 : 22
    const steps = Math.min(110, Math.round(s.width / s.unit / 2.6))
    const [left, right, top, bottom] = [s.width * 0.07, s.width * 0.93, s.height * 0.14, s.height * 0.95]
    const newest = Math.floor(t / PRINT_GAP)
    const slide = t / PRINT_GAP - newest
    for (let row = 0; row < rows; row++) {
      const current = row === rows - 1
      const at = current ? t : (newest - (rows - 2 - row)) * PRINT_GAP
      const base = mix(top, bottom, current ? 1 : (row + 1 - slide) / (rows - 1))
      const spectrum = track.spectrum(at, steps)
      const points: Point[] = Array.from({ length: steps + 1 }, (_, step) => {
        const shape = Math.sin(step / steps * Math.PI) ** 0.6
        return [mix(left, right, step / steps), base - spectrum[step] * shape * s.height * 0.115]
      })
      s.bend(points)
      s.g.lineTo(right, base + s.unit * 2)
      s.g.lineTo(left, base + s.unit * 2)
      s.g.closePath()
      s.g.fillStyle = s.colors.ground
      s.g.fill()
      s.bend(points)
      if (current) s.neon(0.9, 1, 1.3)
      else s.stroke(row / rows, (0.35 + 0.55 * track.loud(at)) * smooth((row + 1 - slide) / 3), 0.8)
    }
  }
}

export function spectrumGlow(track: Track): Drawing {
  return (s, t) => {
    const count = Math.max(16, Math.min(88, Math.round(s.width / s.unit / 3.6)))
    const [left, wide, floor, tall] = [s.width * 0.05, s.width * 0.9, s.height * 0.74, s.height * 0.6]
    const gap = wide / count
    let best = 0
    const values = Array.from({ length: count }, (_, bar) => track.level(t, bar / (count - 1)))
    values.forEach((value, bar) => { if (value > values[best]) best = bar })
    values.forEach((value, bar) => {
      const x = left + bar * gap
      const height = Math.max(s.unit, value * tall)
      let peak = value
      for (let back = 1; back < 14; back++) peak = Math.max(peak, track.level(t - back * 0.05, bar / (count - 1)) - (back * 0.05) ** 2 * 1.1)
      const shade = s.g.createLinearGradient(0, floor - tall, 0, floor)
      shade.addColorStop(0, s.color(1)); shade.addColorStop(0.45, s.color(0.55)); shade.addColorStop(1, s.color(0.05, 0.75))
      s.g.fillStyle = bar === best ? s.color(-1) : shade
      s.g.fillRect(x, floor - height, gap * 0.62, height)
      s.bar(x, floor - peak * tall - s.unit * 2.4, gap * 0.62, s.unit * 0.9, -1, 0.75)
      const mirror = s.g.createLinearGradient(0, floor, 0, floor + height * 0.4)
      mirror.addColorStop(0, s.color(bar === best ? -1 : 0.3, 0.28)); mirror.addColorStop(1, s.color(0.1, 0))
      s.g.fillStyle = mirror
      s.g.fillRect(x, floor + s.unit * 1.5, gap * 0.62, height * 0.4)
    })
    s.glow(left + (best + 0.3) * gap, floor - values[best] * tall, s.unit * 34, 0.8, 0.4 * values[best])
    s.line([left, floor + s.unit * 0.5], [left + wide, floor + s.unit * 0.5], -1, 0.3, 0.6)
  }
}

export function stereoTrace(track: Track): Drawing {
  return (s, t) => {
    const radius = s.side * 0.45
    for (const part of [0.33, 0.66, 1]) s.ring(s.x, s.y, radius * part, -1, 0.1, 0.6)
    s.line([s.x - radius, s.y], [s.x + radius, s.y], -1, 0.08, 0.6)
    s.line([s.x, s.y - radius], [s.x, s.y + radius], -1, 0.08, 0.6)
    const step = 1 / track.data.waveRate
    s.g.lineJoin = 'round'
    for (let trail = 9; trail >= 0; trail--) {
      const from = t - trail * 0.022
      const points: Point[] = []
      const sum = (at: number) => track.wave(at, 'left') + track.wave(at, 'right')
      let [across, up] = [0, 0]
      let [nearX, nearY] = [0, 0]
      for (let index = 0; index < 150; index++) {
        const at = from - index * step
        const side = (track.wave(at, 'right') - track.wave(at, 'left')) * 2.4
        nearX += (sum(at - 11 * step) * 1.1 + side - nearX) * 0.14
        nearY += (sum(at) * 1.1 - nearY) * 0.14
        across += (nearX - across) * 0.14
        up += (nearY - up) * 0.14
        if (index < 30) continue
        const size = Math.hypot(across, up)
        const held = size > 0 ? Math.tanh(size * 2.2) / size * 0.94 : 0
        points.push([s.x + across * held * radius, s.y - up * held * radius])
      }
      s.bend(points)
      if (trail === 0) s.neon(0.55, 1, 1.4)
      else s.add(() => s.stroke(trail / 10, 0.34 * (1 - trail / 11), 0.9))
    }
  }
}

export function glide(track: Track): Drawing {
  const window = 7
  return (s, t) => {
    const [left, now] = [s.width * 0.1, s.width * 0.76]
    const y = (midi: number) => mix(s.height * 0.92, s.height * 0.08, track.height(midi))
    const x = (at: number) => now + (at - t) / window * (now - left)
    for (let midi = Math.ceil(track.low); midi <= track.high; midi++) {
      const root = pitchClass(midi) === 0
      s.line([left, y(midi)], [s.width * 0.97, y(midi)], -1, root ? 0.24 : 0.055, 0.5)
      if (root) s.label(left - s.unit * 4, y(midi), noteName(midi), 'right')
    }
    s.line([now, s.height * 0.05], [now, s.height * 0.95], -1, 0.22, 0.6)
    s.g.lineCap = 'round'
    const seen = track.within(t - window, t + 2.4).filter(([start]) => start > t - window)
    seen.forEach(([start, end, midi], index) => {
      const before = seen.slice(Math.max(0, index - 6), index).reverse().find(([, last, other]) => Math.abs(start - last) < 0.14 && Math.abs(other - midi) <= 4)
      const age = clamp((t - start) / window)
      const place = track.height(midi)
      if (start > t) { s.line([x(start), y(midi)], [x(end), y(midi)], -1, 0.22, 1.2); return }
      const tail: Point[] = before ? [[x(start) - s.unit * 3, y(before[2])], [x(start) + s.unit * 0.5, mix(y(before[2]), y(midi), 0.5)]] : []
      const finish = Math.min(end, t)
      for (let step = 0; step <= 12; step++) {
        const at = mix(start, finish, step / 12)
        tail.push([x(at), y(midi) + Math.sin(at * 34) * s.unit * 1.1 * smooth((at - start - 0.25) / 0.4)])
      }
      s.bend(tail)
      s.neon(place, 1 - age * 0.8, 1.8)
    })
    for (const [, , midi] of track.sounding(t)) {
      s.glow(now, y(midi), s.unit * 20, track.height(midi), 0.8)
      s.disc(now, y(midi), s.unit * 3, -1)
      if (midi === Math.max(...track.sounding(t).map((tone) => tone[2]))) s.text(now + s.unit * 8, y(midi), noteName(midi), -1, 1, { size: s.roomy ? 13 : 18, bold: true })
    }
  }
}

function pens(track: Track): readonly { name: string; at: (moment: number) => number }[] {
  return [
    { name: 'LOW', at: (moment) => track.level(moment, 0.06) },
    { name: 'MID', at: (moment) => track.level(moment, 0.45) },
    { name: 'HIGH', at: (moment) => track.level(moment, 0.92) },
    { name: 'LEVEL', at: (moment) => track.loud(moment) },
    { name: 'WIDTH', at: (moment) => [0.2, 0.4, 0.6, 0.8].reduce((sum, place) => sum + Math.abs(track.pan(moment, place)), 0) / 1.6 },
    { name: 'PITCH', at: (moment) => track.height(track.top(moment)) }
  ]
}

export function paperRoll(track: Track): Drawing {
  const rows = pens(track)
  const window = 9
  return (s, t) => {
    const [left, now] = [s.width * (s.roomy ? 0.15 : 0.05), s.width * 0.86]
    const x = (at: number) => now - (t - at) / window * (now - left)
    const [top, tall] = [s.height * 0.2, s.height * 0.76 / rows.length]
    for (let beat = Math.ceil(track.beat(t - window)); beat < track.beat(t) + 3; beat++) {
      const at = x(track.timeOfBar(beat / BEATS))
      if (at > left && at < s.width * 0.98) s.line([at, s.height * 0.05], [at, s.height * 0.97], -1, beat % BEATS === 0 ? 0.2 : 0.07, 0.5)
    }
    for (const [at, kind, strength] of track.hits(t - window, t)) {
      const base = s.height * 0.11
      const height = s.height * 0.07 * strength
      s.line([x(at), base], [x(at), base + (kind === 0 ? height : -height)], [0, 0.5, 1][kind], 0.95, 1.1)
    }
    s.label(left - s.unit * 5, s.height * 0.11, 'HITS', 'right')
    rows.forEach(({ name, at }, row) => {
      const base = top + tall * (row + 0.86)
      const steps = Math.round((now - left) / s.unit / 1.5)
      const points: Point[] = Array.from({ length: steps + 1 }, (_, step) => {
        const moment = t - window * (1 - step / steps)
        return [mix(left, now, step / steps), base - (moment < 0 ? 0 : at(moment)) * tall * 0.95]
      })
      s.line([left, base], [s.width * 0.97, base], -1, 0.1, 0.5)
      s.trace(points)
      s.g.lineJoin = 'round'
      s.neon(row / (rows.length - 1), 0.95, 1)
      const pen = points[points.length - 1]
      s.line([pen[0], pen[1]], [s.width * 0.97, pen[1] - s.unit * 5], -1, 0.5, 0.8)
      s.disc(...pen, s.unit * 1.9, -1)
      s.label(left - s.unit * 5, base - tall * 0.3, name, 'right')
    })
  }
}

interface Knot { x: number; y: number; place: number }

function gelRing(s: Stage, track: Track, t: number, count: number, depth: number): Knot[] {
  const lag = depth * 0.07
  const size = s.side * 0.37 * (1 - depth * 0.29)
  return Array.from({ length: count }, (_, index) => {
    const turn = (index + depth * 0.5) / count
    const place = 1 - Math.abs(turn * 2 - 1)
    const side = turn < 0.5 ? 1 : -1
    const angle = turn * TURN - Math.PI / 2 + 0.06 * noise(t * 0.6 + index * 3, depth)
    const level = track.level(t - lag, 1 - place)
    const lean = 1 + 0.3 * side * track.pan(t - lag, 1 - place)
    const reach = size * clamp(0.62 + 0.52 * level * lean + 0.07 * noise(index * 1.7 + t * 1.3, depth + 3), 0.4, 1.12)
    return { x: s.x + Math.cos(angle) * reach * 1.14, y: s.y + Math.sin(angle) * reach, place }
  })
}

function facets(rings: readonly (readonly Knot[])[]): readonly (readonly [Knot, Knot, Knot, number])[] {
  return rings.slice(0, -1).flatMap((outer, depth) => {
    const inner = rings[depth + 1]
    const found: (readonly [Knot, Knot, Knot, number])[] = []
    let [a, b] = [0, 0]
    while (a < outer.length || b < inner.length) {
      const [from, to] = [outer[a % outer.length], inner[b % inner.length]]
      if (b >= inner.length || (a < outer.length && (a + 1) / outer.length <= (b + 1) / inner.length)) { a++; found.push([from, outer[a % outer.length], to, depth]) } else { b++; found.push([from, inner[b % inner.length], to, depth]) }
    }
    return found
  })
}

export function gel(track: Track): Drawing {
  return (s, t) => {
    const { g } = s
    const loud = track.loud(t)
    const rings = (s.roomy ? [24, 14, 8, 1] : [16, 9, 5, 1]).map((count, depth) => gelRing(s, track, t, count, depth))
    const heart = { x: s.x + s.side * 0.03 * Math.sin(t * 1.1), y: s.y + s.side * 0.03 * Math.cos(t * 0.9), place: 0.5 }
    rings[3] = [heart]
    const outer = rings[0].map(({ x, y }): Point => [x, y])
    s.glow(s.x, s.y, s.side * 0.72, 0.3, 0.22 + 0.35 * loud)
    s.trace(outer, true)
    const body = g.createRadialGradient(s.x - s.side * 0.12, s.y - s.side * 0.16, 0, s.x, s.y, s.side * 0.52)
    body.addColorStop(0, s.color(0.9, 0.34)); body.addColorStop(0.45, s.color(0.4, 0.3)); body.addColorStop(0.85, s.color(0.1, 0.4)); body.addColorStop(1, s.color(0.7, 0.6))
    g.fillStyle = body
    g.lineJoin = 'round'
    g.fill()
    const mesh = facets(rings)
    g.save()
    s.trace(outer, true)
    g.clip()
    s.add(() => {
      for (const [a, b, c, depth] of mesh) {
        const [mx, my] = [(a.x + b.x + c.x) / 3 - s.x, (a.y + b.y + c.y) / 3 - s.y]
        const facing = 0.5 + 0.5 * Math.sin(Math.atan2(my, mx) * 3 + depth * 2.1 + t * 0.8)
        const shade = g.createLinearGradient(a.x, a.y, c.x, c.y)
        const place = clamp((a.place + b.place) / 2 * 0.8 + depth * 0.09)
        shade.addColorStop(0, s.color(place, 0.08 + 0.3 * facing)); shade.addColorStop(1, s.color(clamp(place + 0.25), 0.03 + 0.12 * facing))
        g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.lineTo(c.x, c.y); g.closePath()
        g.fillStyle = shade; g.fill()
        s.stroke(clamp(place + 0.1), 0.34 + 0.12 * depth, 0.65)
      }
      g.lineWidth = s.unit * 13; g.strokeStyle = s.color(0.55, 0.16); s.trace(outer, true); g.stroke()
      g.lineWidth = s.unit * 5; g.strokeStyle = s.color(0.95, 0.24); g.stroke()
    })
    s.glow(s.x - s.side * 0.15, s.y - s.side * 0.19, s.side * 0.2, -1, 0.3)
    s.glow(s.x + s.side * 0.14, s.y + s.side * 0.2, s.side * 0.17, 0.95, 0.4)
    g.restore()
    s.trace(outer, true)
    s.neon(0.85, 0.95, 1)
    rings.forEach((ring, depth) => ring.forEach(({ x, y, place }) => {
      const level = track.level(t, 1 - place)
      if (depth === 0) s.glow(x, y, s.unit * (6 + 12 * level), place, 0.85)
      s.disc(x, y, s.unit * (depth === 0 ? 1.5 + 1.6 * level : 1.1), -1, depth === 0 ? 1 : 0.75)
    }))
    s.glow(heart.x, heart.y, s.side * (0.05 + 0.07 * track.strike(t, 0)), -1, 0.7)
  }
}
