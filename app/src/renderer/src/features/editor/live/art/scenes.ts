import { dividedEnd } from '../noteGap'
import type { Drawing, Point } from './stage'
import { BEATS, chance, clamp, mix, noise, noteName, smooth, type Track } from './track'

const TURN = Math.PI * 2

export function tracker(track: Track): Drawing {
  const targets = [
    { name: 'KICK', low: 0, high: 0.14, kind: 0 }, { name: 'BODY', low: 0.18, high: 0.42, kind: 1 },
    { name: 'LEAD', low: 0.4, high: 0.64, kind: 1 }, { name: 'AIR', low: 0.72, high: 1, kind: 2 }
  ] as const
  return (s, t) => {
    const gap = s.unit * (s.roomy ? 13 : 19)
    const [columns, rows] = [Math.floor(s.width / gap), Math.floor(s.height / gap)]
    for (let row = 0; row < rows; row++) {
      const level = track.level(t, 1 - (row + 0.5) / rows)
      for (let column = 0; column < columns; column++) {
        const [x, y] = [(column + 0.5) / columns * s.width, (row + 0.5) / rows * s.height]
        const angle = Math.PI * noise(column * 0.19 + t * 0.12, Math.floor(row / 2)) + level * 1.6
        const reach = s.unit * (1.2 + 2.6 * level)
        s.line([x - Math.cos(angle) * reach, y - Math.sin(angle) * reach], [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach], -1, 0.16 + 0.3 * level, 0.45)
      }
    }
    const seek = (from: number, low: number, high: number): Point => {
      let [sum, weight, sway] = [(low + high) / 2 * 0.0001, 0.0001, 0]
      for (let step = 0; step <= 6; step++) {
        const place = mix(low, high, step / 6)
        const level = track.level(from, place) ** 3
        sum += place * level; sway += track.pan(from, place) * level; weight += level
      }
      return [s.x + clamp(sway / weight * 1.6 + 0.7 * noise(from * 0.6, low * 40 + 3), -1, 1) * s.width * 0.33, mix(s.height * 0.88, s.height * 0.12, sum / weight)]
    }
    const heads = targets.map(({ low, high }) => seek(t, low, high))
    s.bend(heads)
    s.stroke(-1, 0.45, 0.5)
    targets.forEach(({ name, low, high, kind }, index) => {
      const head = heads[index]
      const size = s.unit * (12 + 7 * track.level(t, (low + high) / 2))
      const corner = size * 0.36
      const struck = track.strike(t, kind) > 0.25
      for (const [across, down] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        s.trace([[head[0] + across * size, head[1] + down * (size - corner)], [head[0] + across * size, head[1] + down * size], [head[0] + across * (size - corner), head[1] + down * size]])
        s.stroke(struck ? s.accent : -1, struck ? 1 : 0.7, 0.9)
      }
      s.disc(...head, s.unit * 1.2, -1)
      if (!s.roomy) return
      const body = `${name} ${Math.round(50 * 240 ** ((low + high) / 2))} Hz`
      const wide = s.unit * (body.length * 3.4 + 5)
      const x = index % 2 === 0 ? head[0] + size + s.unit * 4 : head[0] - size - s.unit * 4 - wide
      s.bar(x, head[1] - s.unit * 4.5, wide, s.unit * 9, -1)
      s.text(x + wide / 2, head[1] + s.unit * 0.4, body, s.hollow, 1, { size: 5.8, align: 'center' })
    })
  }
}

export function plexus(track: Track): Drawing {
  const count = 130
  const cloud = Array.from({ length: count }, (_, index) => {
    const [up, angle] = [1 - 2 * (index + 0.5) / count, index * 2.399963]
    const flat = Math.sqrt(1 - up * up)
    return [Math.cos(angle) * flat, up, Math.sin(angle) * flat, 0.62 + 0.38 * chance(index)] as const
  })
  return (s, t) => {
    const [turn, tilt] = [t * 0.24, 0.35 + 0.15 * Math.sin(t * 0.2)]
    const punch = track.strike(t, 0, 4)
    const radius = s.side * 0.4
    const points = cloud.map(([x, y, z, far], index) => {
      const level = track.level(t, (y + 1) / 2)
      const reach = radius * (far * (0.72 + 0.12 * punch) + 0.42 * level * (0.4 + 0.6 * chance(index + 7)))
      const [ax, az] = [x * Math.cos(turn) + z * Math.sin(turn), z * Math.cos(turn) - x * Math.sin(turn)]
      const [ay, bz] = [y * Math.cos(tilt) - az * Math.sin(tilt), y * Math.sin(tilt) + az * Math.cos(tilt)]
      const near = 1 / (1.5 - bz * 0.45) * 1.5
      return { x: s.x + ax * reach * near, y: s.y - ay * reach * near, depth: (bz + 1) / 2, level }
    })
    const limit = radius * 0.52
    s.add(() => {
      for (let a = 0; a < count; a++) {
        for (let b = a + 1; b < count; b++) {
          const [from, to] = [points[a], points[b]]
          const gap = Math.hypot(from.x - to.x, from.y - to.y)
          if (gap > limit || Math.abs(from.depth - to.depth) > 0.35) continue
          const depth = (from.depth + to.depth) / 2
          s.line([from.x, from.y], [to.x, to.y], from.level + to.level > 0.7 ? s.accent : -1, (1 - gap / limit) * (0.08 + 0.6 * depth ** 2), 0.45)
        }
      }
    })
    points.forEach(({ x, y, depth, level }) => { s.disc(x, y, s.unit * (0.5 + 1 * depth ** 2 + 0.6 * level), -1, 0.25 + 0.75 * depth) })
  }
}

export function trace(track: Track): Drawing {
  const window = 8
  return (s, t) => {
    const rows = s.roomy ? 26 : 13
    const [left, now] = [s.width * 0.03, s.width * 0.9]
    const steps = Math.round(s.width / s.unit / 3)
    s.g.lineCap = 'round'
    for (const [at, kind, strength] of track.hits(t - window, t)) {
      if (kind !== 0) continue
      const x = now - (t - at) / window * (now - left)
      const y = s.height * 0.84
      s.add(() => {
        for (let turn = 1; turn <= 5; turn++) {
          s.g.beginPath()
          s.g.arc(x, y, s.unit * turn * 5 * strength * smooth((t - at) * 3), Math.PI * 0.95, Math.PI * (0.95 + 1.25 * smooth((t - at) * 2)))
          s.stroke(s.accent, 0.75 * (1 - (t - at) / window) / turn ** 0.4, 0.5)
        }
      })
    }
    for (let row = 0; row < rows; row++) {
      const place = 1 - row / (rows - 1)
      const base = mix(s.height * 0.14, s.height * 0.92, row / (rows - 1))
      const points: Point[] = Array.from({ length: steps + 1 }, (_, step) => {
        const at = t - window * (1 - step / steps)
        const bow = noise(at * 0.35, 5) * s.height * 0.1 * Math.sin(place * Math.PI)
        return [mix(left, now, step / steps), base + bow - (at < 0 ? 0 : track.level(at, place)) * s.height * 0.12]
      })
      const shade = s.g.createLinearGradient(left, 0, now, 0)
      shade.addColorStop(0, s.color(-1, 0)); shade.addColorStop(0.3, s.color(-1, 0.5)); shade.addColorStop(1, s.color(-1, 0.95))
      s.bend(points)
      s.g.strokeStyle = shade
      s.g.lineWidth = s.unit * 0.55
      s.g.stroke()
      const head = points[steps]
      const level = track.level(t, place)
      s.disc(...head, s.unit * (0.8 + 0.8 * level), level > 0.6 ? s.accent : -1)
    }
  }
}

export function rhythmScore(track: Track): Drawing {
  const [bars, systems] = [4, 2]
  return (s, t) => {
    const page = Math.max(0, Math.floor(track.bar(t) / (bars * systems))) * bars * systems
    const [left, wide] = [s.width * 0.05, s.width * 0.9]
    for (let system = 0; system < systems; system++) {
      const first = page + system * bars
      const [top, tall] = [s.height * (0.07 + system * 0.47), s.height * 0.4]
      const x = (at: number) => left + (track.bar(at) - first) / bars * wide
      const [from, to] = [track.timeOfBar(first), track.timeOfBar(first + bars)]
      for (let beat = 0; beat <= bars * BEATS; beat++) s.line([left + beat / bars / BEATS * wide, top], [left + beat / bars / BEATS * wide, top + tall], -1, beat % BEATS === 0 ? 0.3 : 0.07, 0.5)
      for (let bar = 0; bar < bars; bar++) s.label(left + (bar + 0.04) / bars * wide, top - s.unit * 5, String(first + bar + 1))
      const lines = [0.92, 0.74, 0.58].map((part) => top + tall * part)
      lines.forEach((y) => s.line([left, y], [left + wide, y], -1, 0.16, 0.5))
      s.g.lineCap = 'round'
      for (const [at, kind, strength] of track.hits(from, to)) {
        const age = t - at
        const played = age >= 0
        const fresh = played ? Math.exp(-age * 5) : 0
        const [y, size, place] = [lines[kind], s.unit * (1.2 + 2.2 * strength + 1.5 * fresh), fresh > 0.3 ? s.accent : -1]
        const alpha = played ? 1 : 0.2
        if (kind === 0) s.disc(x(at), y, size, place, alpha)
        else if (kind === 1) { s.line([x(at) - size * 0.7, y - size * 0.7], [x(at) + size * 0.7, y + size * 0.7], place, alpha, 0.7); s.line([x(at) - size * 0.7, y + size * 0.7], [x(at) + size * 0.7, y - size * 0.7], place, alpha, 0.7) } else s.line([x(at), y - size], [x(at), y + size], place, alpha, 0.7)
      }
      for (const tone of track.within(from, to)) {
        const [start, end, midi] = tone
        const y = top + tall * mix(0.46, 0.02, track.height(midi))
        const x0 = Math.max(left, x(start))
        const x1 = Math.min(left + wide, dividedEnd(x0, x(end) - s.unit, x(track.repeat(tone)), s.unit * 1.1 + s.noteGap, 0))
        const live = start <= t && end > t
        s.line([x0, y], [Math.max(x0, x1), y], live ? s.accent : -1, start > t ? 0.2 : 0.9, 1.1)
      }
      if (t >= from && t < to) { s.trace([[x(t), top - s.unit * 3], [x(t), top + tall]]); s.stroke(s.accent, 1, 0.7) }
    }
  }
}

export function flow(track: Track): Drawing {
  const wells = Array.from({ length: 9 }, (_, index) => ({ place: index / 8, x: 0.12 + 0.76 * chance(index + 3), y: 0.14 + 0.72 * chance(index * 5 + 1), spin: index % 2 ? 1 : -1 }))
  return (s, t) => {
    const spots = wells.map(({ place, x, y, spin }) => ({
      x: s.width * (x + 0.05 * Math.sin(t * 0.3 + place * 9)), y: s.height * (y + 0.05 * Math.cos(t * 0.26 + place * 7)),
      power: track.level(t, place), spin
    }))
    const count = s.roomy ? 900 : 300
    const step = s.unit * 4.2
    s.g.lineCap = 'round'
    for (let line = 0; line < count; line++) {
      const life = (t * (0.18 + 0.1 * chance(line)) + chance(line + 90)) % 1
      const born = Math.floor(t * (0.18 + 0.1 * chance(line)) + chance(line + 90))
      let [x, y] = [s.width * (chance(line * 3 + born * 17) * 1.1 - 0.05), s.height * (chance(line * 7 + born * 29) * 1.1 - 0.05)]
      const points: Point[] = [[x, y]]
      for (let index = 0; index < 22; index++) {
        let [vx, vy] = [0.5, 0.18 * Math.sin(y / s.side * 5 + t * 0.2)]
        for (const { x: cx, y: cy, power, spin } of spots) {
          const [dx, dy] = [(x - cx) / s.side, (y - cy) / s.side]
          const pull = (0.02 + 0.09 * power) / (dx * dx + dy * dy + 0.012)
          vx += (-dy * spin + dx * 0.35) * pull * 1.6; vy += (dx * spin + dy * 0.35) * pull * 1.6
        }
        const size = Math.hypot(vx, vy) || 1
        x += vx / size * step; y += vy / size * step
        points.push([x, y])
      }
      s.bend(points)
      s.stroke(-1, 0.34 * Math.sin(life * Math.PI), 0.45)
    }
    const loudest = spots.reduce((best, spot) => spot.power > best.power ? spot : best)
    for (const spot of spots) {
      const size = s.unit * (4 + 11 * spot.power)
      s.disc(spot.x, spot.y, size, s.hollow)
      s.ring(spot.x, spot.y, size, spot === loudest ? s.accent : -1, 1, 0.9)
    }
  }
}

export function starChart(track: Track): Drawing {
  const phrase = 4
  const phrases = Math.ceil(track.bars / phrase)
  const homes = Array.from({ length: phrases }, (_, index) => ({ x: 0.5 + 0.4 * Math.cos(index * 2.4 + 0.5) * Math.sqrt((index + 0.6) / phrases), y: 0.5 + 0.38 * Math.sin(index * 2.4 + 0.5) * Math.sqrt((index + 0.6) / phrases) }))
  return (s, t) => {
    const now = clamp(Math.floor(track.bar(t) / phrase), 0, phrases - 1)
    const eye = smooth((track.bar(t) / phrase - now) * phrase / 0.7)
    const [from, to] = [homes[Math.max(0, now - 1)], homes[now]]
    const zoom = s.roomy ? 1.5 : 2
    const place = ({ x, y }: { x: number; y: number }): Point => [s.x + (x - mix(from.x, to.x, eye)) * s.width * zoom, s.y + (y - mix(from.y, to.y, eye)) * s.height * zoom]
    for (let star = 0; star < 260; star++) s.disc(...place({ x: chance(star) * 1.8 - 0.4, y: chance(star + 400) * 1.8 - 0.4 }), s.unit * (0.25 + 0.7 * chance(star + 9) ** 4), -1, 0.15 + 0.35 * chance(star + 5))
    s.trace(homes.map(place))
    s.stroke(-1, 0.14, 0.6)
    homes.forEach((home, index) => {
      const [cx, cy] = place(home)
      const orbit = s.side * (index === now ? 0.46 : 0.24)
      const start = track.timeOfBar(index * phrase)
      const end = track.timeOfBar((index + 1) * phrase)
      const lit = index === now ? 1 : index < now ? 0.45 : 0.14
      for (let bar = 0; bar < phrase; bar++) {
        s.g.beginPath()
        s.g.ellipse(cx, cy, orbit * (0.4 + bar * 0.2), orbit * (0.26 + bar * 0.13), index * 1.1 + t * 0.03, 0, TURN)
        s.stroke(-1, 0.28 * lit, 0.4)
      }
      const stars = track.data.notes.filter(([at]) => at >= start && at < end).map(([at, until, midi]): readonly [Point, number, number] => {
        const bar = track.bar(at) - index * phrase
        const angle = (bar % 1) * TURN + index
        const reach = orbit * (0.4 + Math.floor(bar) * 0.2)
        return [[cx + Math.cos(angle) * reach + noise(midi, 2) * s.unit * 5, cy + Math.sin(angle) * reach * 0.65 - (track.height(midi) - 0.5) * orbit * 0.35], at, until - at]
      })
      s.trace(stars.filter(([, at]) => at <= t).slice(-40).map(([point]) => point))
      s.stroke(-1, 0.3 * lit, 0.4)
      for (const [point, at, held] of stars) {
        const fresh = at <= t ? Math.exp(-(t - at) * 1.8) : 0
        s.disc(...point, s.unit * clamp(0.6 + held * 0.9, 0.6, 1.8), fresh > 0.4 ? s.accent : -1, at <= t ? Math.max(lit, 0.4) : 0.25)
        if (fresh > 0.4) s.ring(...point, s.unit * (2 + 5 * (1 - fresh)), s.accent, fresh, 0.5)
      }
      const power = index === now ? track.loud(t) : 0.12
      s.disc(cx, cy, s.unit * (1.4 + 9 * power), s.accent, lit)
      if (index === now) s.label(cx + orbit * 0.2, cy - orbit * 0.62, `${index + 1} / ${phrases}`)
    })
    const top = track.sounding(t)[0]
    if (top) s.label(s.width * 0.95, s.height * 0.94, noteName(top[2]), 'right')
  }
}
