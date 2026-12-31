import { dividedEnd } from '../noteGap'
import type { Drawing, Point } from './stage'
import { clamp, className, mix, noise, pitchClass, smooth, type Tone, type Track } from './track'

const TURN = Math.PI * 2
const FIFTHS = Array.from({ length: 12 }, (_, index) => index * 7 % 12)

export function thread(track: Track): Drawing {
  return (s, t) => {
    const radius = s.side * (s.roomy ? 0.39 : 0.45)
    const angleOf = (midi: number) => FIFTHS.indexOf(pitchClass(midi)) / 12 * TURN - Math.PI / 2
    const live = track.within(t - 2.6, t)
    let [px, py, weight] = [0, 0, 1.4]
    for (const [start, end, midi] of live) {
      const pull = Math.exp(-Math.max(0, t - end) * 1.4) * smooth((t - start) / 0.15) * 0.5
      px += Math.cos(angleOf(midi)) * pull; py += Math.sin(angleOf(midi)) * pull; weight += pull
    }
    const knot: Point = [s.x + px / weight * radius * 0.7, s.y + py / weight * radius * 0.7]
    s.ring(s.x, s.y, radius, -1, 0.22, 0.6)
    s.ring(s.x, s.y, radius * 0.66, -1, 0.08, 0.5)
    const sounding = new Set(track.sounding(t).map(([, , midi]) => pitchClass(midi)))
    s.add(() => {
      live.forEach(([start, end, midi], index) => {
        const [age, left] = [t - start, Math.max(0, t - end)]
        const alpha = Math.exp(-left * 1.5) * (1 - left / 2.6)
        const reach = radius * (0.72 + 0.28 * track.height(midi))
        for (let strand = 0; strand < 18; strand++) {
          const angle = angleOf(midi) + (strand / 17 - 0.5) * 0.42 + 0.03 * noise(start * 9 + strand, 1)
          const tip: Point = [s.x + Math.cos(angle) * reach, s.y + Math.sin(angle) * reach]
          const pluck = Math.exp(-age * 3.2) * Math.sin(age * 58 + strand * 0.4) * s.unit * 9
          const slack = (strand / 17 - 0.5) * s.unit * 16 + pluck
          const middle: Point = [(tip[0] + knot[0]) / 2 - Math.sin(angle) * slack, (tip[1] + knot[1]) / 2 + Math.cos(angle) * slack]
          s.g.beginPath(); s.g.moveTo(...knot); s.g.quadraticCurveTo(...middle, ...tip)
          s.stroke(clamp(0.45 + 0.5 * track.height(midi) + 0.1 * (index % 2)), alpha * (0.3 + 0.4 * Math.exp(-age * 2)), 0.4)
          if (strand % 6 === 0) s.disc(...tip, s.unit * 1.1, -1, alpha)
        }
      })
    })
    s.disc(...knot, s.unit * (3 + 5 * track.loud(t)), -1)
    FIFTHS.forEach((pitch, index) => {
      const angle = index / 12 * TURN - Math.PI / 2
      const on = sounding.has(pitch)
      s.text(s.x + Math.cos(angle) * radius * 1.13, s.y + Math.sin(angle) * radius * 1.13, className(pitch), -1, on ? 1 : 0.35, { size: 8, align: 'center', bold: on })
    })
  }
}

export function unravel(track: Track): Drawing {
  const window = 4
  return (s, t) => {
    const [left, now] = [0, s.width * 0.44]
    const x = (at: number) => now + (at - t) / window * (now - left)
    const y = (midi: number) => mix(s.height * 0.92, s.height * 0.08, track.height(midi))
    s.g.lineCap = 'round'
    for (const [start, end, midi] of track.within(t - window * 1.2, t + window * 1.3)) {
      const [row, place] = [y(midi), clamp(1 - track.height(midi) * 0.95)]
      if (end > t) {
        const from = Math.max(now, x(start))
        s.line([from, row], [Math.max(from, x(end) - s.unit * 2), row], 1 - place, start <= t ? 1 : 0.7, 0.9)
        s.disc(from, row, s.unit * 0.9, -1, 0.9)
      }
      if (start > t) continue
      const [strands, last] = [s.roomy ? 13 : 8, Math.min(end, t)]
      s.add(() => {
        for (let strand = 0; strand < strands; strand++) {
          const lean = strand / (strands - 1) - 0.5
          const points: Point[] = Array.from({ length: 15 }, (_, step) => {
            const at = mix(start, last, step / 14)
            const age = (t - at) / window
            const loose = age ** 1.25 * s.height * 0.25
            return [x(at) - age * s.unit * 14 * lean, row + lean * loose * 1.3 + noise(at * 2.4 + strand * 5 + midi, strand) * loose * 0.8]
          })
          s.bend(points)
          s.stroke(clamp(1 - place + lean * 0.25), 0.62 * (1 - clamp((t - last) / window)) ** 1.2 + 0.06, 0.4)
        }
      })
      if (end > t) s.disc(now, row, s.unit * 1.8, -1)
    }
    s.line([now, s.height * 0.04], [now, s.height * 0.96], -1, 0.18, 0.5)
  }
}

export function listeningScore(track: Track): Drawing {
  const window = 4.5
  return (s, t) => {
    const now = s.width * 0.45
    const x = (at: number) => now + (at - t) / window * now
    const y = (midi: number) => mix(s.height * 0.84, s.height * 0.12, track.height(midi))
    for (let step = 0; step <= 4; step++) s.line([0, s.height * (0.12 + step * 0.18)], [s.width, s.height * (0.12 + step * 0.18)], -1, 0.07, 0.5)
    const seen = track.within(t - window, t + window * (s.width - now) / now)
    seen.forEach((tone, index) => {
      const [start, end, midi] = tone
      const [x0, x1, row, deep] = [x(start), x(end), y(midi), track.height(midi) < 0.36]
      const done = start <= t
      const place = deep ? 0.33 : 0.67
      const alpha = done ? 1 : 0.28
      if (deep) {
        const tall = s.unit * 3.4
        const stop = dividedEnd(x0, x1 - s.unit, x(track.repeat(tone)), s.unit * 0.6 + s.noteGap, 1)
        if (done) s.bar(x0, row - tall / 2, Math.max(1, Math.min(stop, now - s.unit) - x0), tall, place, 0.95)
        s.g.strokeStyle = s.color(done ? place : -1, alpha); s.g.lineWidth = s.unit * 0.6
        s.g.strokeRect(x0, row - tall / 2, Math.max(1, stop - x0), tall)
        for (let hatch = x0 + s.unit * 2; hatch < x1 - s.unit * 2; hatch += s.unit * 3) if (hatch > now) s.line([hatch, row + tall / 2], [hatch + s.unit * 1.6, row - tall / 2], -1, 0.22, 0.5)
        return
      }
      const before: Tone | undefined = seen.slice(Math.max(0, index - 4), index).reverse().find(([, , other]) => track.height(other) >= 0.36)
      const color = done ? place : -1
      if (before) s.line([x0, y(before[2])], [x0, row], color, alpha * 0.8, 0.45)
      s.line([x0, row], [x1, row], color, alpha, done ? 0.9 : 0.45)
      s.line([x1, row - s.unit * 1.6], [x1, row + s.unit * 1.6], color, alpha, 0.8)
      if (end - start > 0.6) { s.g.beginPath(); s.g.arc((x0 + x1) / 2, row, s.unit * 4, Math.PI, 0); s.stroke(color, alpha * 0.8, 0.7) }
      const hit = done ? Math.exp(-(t - start) * 4) : 0
      if (hit > 0.05) s.ring(x0, row, s.unit * (2 + 7 * (1 - hit)), -1, hit, 0.5)
    })
    for (const [at, kind, strength] of track.hits(t - window, t + window * 1.2)) {
      const row = s.height * 0.93
      const size = s.unit * (1.4 + 3 * strength)
      const done = at <= t
      if (kind === 0) { s.trace([[x(at), row - size], [x(at) + size * 0.7, row], [x(at), row + size], [x(at) - size * 0.7, row]], true); if (done) s.fill(-1, 0.9); else s.stroke(-1, 0.3, 0.5) } else s.line([x(at), row - size * 0.7], [x(at) + (kind === 1 ? size * 0.6 : 0), row + size * 0.7], -1, done ? 0.8 : 0.25, 0.5)
    }
    s.line([now, 0], [now, s.height], 1, 1, 0.7)
    s.trace([[now - s.unit * 3.4, 0], [now + s.unit * 3.4, 0], [now, s.unit * 5.5]], true)
    s.fill(1)
  }
}

export function arcs(track: Track): Drawing {
  const bars = track.bars
  const prints = Array.from({ length: bars }, (_, bar) => {
    const print = new Float32Array(12)
    const [from, to] = [track.timeOfBar(bar), track.timeOfBar(bar + 1)]
    for (const [start, end, midi] of track.within(from, to)) print[pitchClass(midi)] += Math.min(end, to) - Math.max(start, from)
    const size = Math.hypot(...print) || 1
    return print.map((value) => value / size)
  })
  const twins = prints.flatMap((print, bar) => {
    const same = prints.slice(0, bar).flatMap((other, index) => print.reduce((sum, value, pitch) => sum + value * other[pitch], 0) > 0.93 ? [index] : [])
    return [...new Set([same[0], same[same.length - 1]])].flatMap((other) => other === undefined ? [] : [[other, bar] as const])
  })
  return (s, t) => {
    const radius = s.side * 0.45
    const at = (bar: number) => s.x - radius * 0.97 + bar / bars * radius * 1.94
    const now = track.bar(t)
    s.ring(s.x, s.y, radius, -1, 0.4, 0.8)
    s.g.beginPath(); s.g.arc(s.x, s.y, radius + s.unit * 4, -Math.PI / 2, -Math.PI / 2 + TURN * clamp(now / bars)); s.stroke(s.accent, 1, 0.8)
    for (let tick = 0; tick < bars; tick++) {
      const angle = tick / bars * TURN - Math.PI / 2
      s.line([s.x + Math.cos(angle) * radius, s.y + Math.sin(angle) * radius], [s.x + Math.cos(angle) * radius * (tick % 4 ? 0.975 : 0.95), s.y + Math.sin(angle) * radius * (tick % 4 ? 0.975 : 0.95)], -1, 0.5, 0.6)
    }
    s.g.save()
    s.g.beginPath(); s.g.arc(s.x, s.y, radius, 0, TURN); s.g.clip()
    s.add(() => {
      for (const [from, to] of twins) {
        const met = smooth((now - to) / 0.8)
        const [x0, x1] = [at(from + 0.5), at(to + 0.5)]
        const live = Math.floor(now) === to ? 1 : 0
        const half = (x1 - x0) / 2
        const apart = Math.min(s.unit * 1.5, half / 3)
        for (let strand = 0; strand < 5; strand++) {
          s.g.beginPath()
          s.g.arc((x0 + x1) / 2, s.y, half + (strand - 2) * apart, Math.PI, Math.PI + Math.PI * Math.max(0.0001, now > to ? met : 0), to % 2 === 1)
          s.stroke(live ? s.accent : -1, 0.16 + 0.6 * live, 0.4)
        }
        s.g.beginPath(); s.g.arc((x0 + x1) / 2, s.y, half, 0, TURN); s.stroke(-1, 0.05, 0.5)
      }
    })
    const steps = Math.round(radius * 1.94 / s.unit / 1.5)
    for (let step = 0; step < steps; step++) {
      const bar = step / steps * bars
      const moment = track.timeOfBar(bar)
      const loud = track.loud(moment) * s.side * 0.2
      const played = bar <= now
      s.line([at(bar), s.y - loud], [at(bar), s.y + loud], -1, played ? 0.95 : 0.2, 0.5)
    }
    s.g.restore()
    s.line([at(now), s.y - radius * 0.42], [at(now), s.y + radius * 0.42], s.accent, 1, 0.7)
  }
}
