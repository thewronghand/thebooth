import type { Drawing, Point } from './stage'
import { BEATS, chance, clamp, mix, noise, noteName, pitchClass, smooth, type Track } from './track'

const TURN = Math.PI * 2

export function tracker(track: Track): Drawing {
  const targets = [
    { name: 'KICK', low: 0, high: 0.14, kind: 0 }, { name: 'BODY', low: 0.18, high: 0.42, kind: 1 },
    { name: 'LEAD', low: 0.4, high: 0.64, kind: 1 }, { name: 'AIR', low: 0.72, high: 1, kind: 2 }
  ] as const
  return (s, t) => {
    const [columns, rows] = [Math.round(s.width / s.unit / 7), 22]
    const spot = (across: number, place: number): Point => [s.x + across * s.width * 0.36, mix(s.height * 0.9, s.height * 0.1, place)]
    for (let row = 0; row < rows; row++) {
      const place = (row + 0.5) / rows
      const [level, pan] = [track.level(t, place), track.pan(t, place)]
      for (let column = 0; column < columns; column++) {
        const across = (column + 0.5) / columns * 2 - 1
        const near = Math.exp(-(((across - pan * 0.7) * 2.6) ** 2)) * level
        const [x, y] = [s.x + across * s.width * 0.47, mix(s.height * 0.96, s.height * 0.04, place)]
        s.disc(x, y, s.unit * (0.35 + 1.9 * near), place, 0.16 + 0.75 * near)
      }
    }
    const seek = (from: number, low: number, high: number): Point => {
      let [sum, weight, sway] = [0, 0.0001, 0]
      for (let step = 0; step <= 6; step++) {
        const place = mix(low, high, step / 6)
        const level = track.level(from, place) ** 3
        sum += place * level; sway += track.pan(from, place) * level; weight += level
      }
      return spot(clamp(sway / weight * 1.6 + 0.7 * noise(from * 0.6, low * 40 + 3), -1, 1), sum / weight)
    }
    const heads = targets.map(({ name, low, high, kind }, index) => {
      const place = index / (targets.length - 1)
      s.bend(Array.from({ length: 26 }, (_, step) => seek(t - step * 0.05, low, high)))
      s.add(() => s.stroke(place, 0.55, 0.9))
      const head = seek(t, low, high)
      const size = s.unit * (11 + 13 * track.level(t, (low + high) / 2) + 7 * track.strike(t, kind))
      const corner = size * 0.42
      for (const [across, down] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        s.trace([[head[0] + across * size, head[1] + down * (size - corner)], [head[0] + across * size, head[1] + down * size], [head[0] + across * (size - corner), head[1] + down * size]])
        s.neon(place, 0.95, 1.3)
      }
      s.disc(...head, s.unit * 1.7, -1)
      if (s.roomy) {
        const body = `${name} ${Math.round(50 * 240 ** ((low + high) / 2))} Hz`
        const right = index % 2 === 0
        s.text(head[0] + (right ? 1 : -1) * (size + s.unit * 4), head[1], body, place, 1, { size: 7, bold: true, align: right ? 'left' : 'right' })
      }
      return head
    })
    s.trace(heads)
    s.g.setLineDash([s.unit * 2, s.unit * 3])
    s.stroke(-1, 0.4, 0.7)
    s.g.setLineDash([])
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
      return { x: s.x + ax * reach * near, y: s.y - ay * reach * near, depth: (bz + 1) / 2, level, place: (y + 1) / 2 }
    })
    const limit = radius * 0.52
    s.add(() => {
      for (let a = 0; a < count; a++) {
        for (let b = a + 1; b < count; b++) {
          const [from, to] = [points[a], points[b]]
          const gap = Math.hypot(from.x - to.x, from.y - to.y)
          if (gap > limit || Math.abs(from.depth - to.depth) > 0.35) continue
          const depth = (from.depth + to.depth) / 2
          s.line([from.x, from.y], [to.x, to.y], from.place, (1 - gap / limit) * (0.1 + 0.45 * depth ** 2) * (0.5 + from.level + to.level), 0.6)
        }
      }
    })
    s.glow(s.x, s.y, radius * (0.55 + 0.35 * punch), 0.5, 0.35 + 0.4 * punch)
    points.forEach(({ x, y, depth, level, place }) => {
      if (level > 0.35) s.glow(x, y, s.unit * 11 * level, place, 0.7 * depth)
      s.disc(x, y, s.unit * (0.6 + 1.5 * depth ** 2 + level), -1, 0.25 + 0.75 * depth)
    })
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
          s.stroke(0, 0.7 * (1 - (t - at) / window) / turn ** 0.4, 0.8)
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
      shade.addColorStop(0, s.color(place, 0)); shade.addColorStop(0.3, s.color(place, 0.45)); shade.addColorStop(1, s.color(place, 1))
      s.bend(points)
      s.g.strokeStyle = shade
      s.g.lineWidth = s.unit * 0.9
      s.g.stroke()
      const head = points[steps]
      const level = track.level(t, place)
      s.glow(...head, s.unit * (4 + 12 * level), place, level)
      s.disc(...head, s.unit * (0.9 + 1.4 * level), -1)
    }
  }
}

export function rhythmScore(track: Track): Drawing {
  const [bars, systems] = [4, 2]
  return (s, t) => {
    const page = Math.floor(track.bar(t) / (bars * systems)) * bars * systems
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
        const [y, size, place] = [lines[kind], s.unit * (1.6 + 3.4 * strength + 4 * fresh), [0, 0.5, 1][kind]]
        const alpha = played ? 1 : 0.2
        if (fresh > 0.05) s.glow(x(at), y, size * 4, place, fresh)
        if (kind === 0) s.disc(x(at), y, size, place, alpha)
        else if (kind === 1) { s.line([x(at) - size * 0.7, y - size * 0.7], [x(at) + size * 0.7, y + size * 0.7], place, alpha, 1.2); s.line([x(at) - size * 0.7, y + size * 0.7], [x(at) + size * 0.7, y - size * 0.7], place, alpha, 1.2) } else s.line([x(at), y - size], [x(at), y + size], place, alpha, 1.1)
      }
      for (const [start, end, midi] of track.within(from, to)) {
        const y = top + tall * mix(0.46, 0.02, track.height(midi))
        const [x0, x1] = [Math.max(left, x(start)), Math.min(left + wide, x(end) - s.unit)]
        const live = start <= t && end > t
        s.line([x0, y], [Math.max(x0, x1), y], -1, start > t ? 0.18 : 0.85, live ? 2.6 : 1.5)
        if (live) s.glow(Math.min(x(t), x1), y, s.unit * 14, 0.7, 0.8)
      }
      if (t >= from && t < to) { s.trace([[x(t), top - s.unit * 3], [x(t), top + tall]]); s.neon(0.8, 1, 1) }
    }
  }
}

export function flow(track: Track): Drawing {
  const wells = Array.from({ length: 9 }, (_, index) => ({ place: index / 8, x: 0.12 + 0.76 * chance(index + 3), y: 0.14 + 0.72 * chance(index * 5 + 1), spin: index % 2 ? 1 : -1 }))
  return (s, t) => {
    const spots = wells.map(({ place, x, y, spin }) => ({
      x: s.width * (x + 0.05 * Math.sin(t * 0.3 + place * 9)), y: s.height * (y + 0.05 * Math.cos(t * 0.26 + place * 7)),
      power: track.level(t, place), spin, place
    }))
    const count = s.roomy ? 520 : 200
    const step = s.unit * 4.2
    s.g.lineCap = 'round'
    s.add(() => {
      for (let line = 0; line < count; line++) {
        const life = (t * (0.18 + 0.1 * chance(line)) + chance(line + 90)) % 1
        const born = Math.floor(t * (0.18 + 0.1 * chance(line)) + chance(line + 90))
        let [x, y] = [s.width * (chance(line * 3 + born * 17) * 1.1 - 0.05), s.height * (chance(line * 7 + born * 29) * 1.1 - 0.05)]
        const points: Point[] = [[x, y]]
        let [tint, heat] = [0, 0.001]
        for (let index = 0; index < 22; index++) {
          let [vx, vy] = [0.5, 0.18 * Math.sin(y / s.side * 5 + t * 0.2)]
          for (const { x: cx, y: cy, power, spin, place } of spots) {
            const [dx, dy] = [(x - cx) / s.side, (y - cy) / s.side]
            const pull = (0.02 + 0.09 * power) / (dx * dx + dy * dy + 0.012)
            vx += (-dy * spin + dx * 0.35) * pull * 1.6; vy += (dx * spin + dy * 0.35) * pull * 1.6
            tint += place * pull; heat += pull
          }
          const size = Math.hypot(vx, vy) || 1
          x += vx / size * step; y += vy / size * step
          points.push([x, y])
        }
        s.bend(points)
        s.stroke(tint / heat, 0.5 * Math.sin(life * Math.PI), 0.75)
      }
    })
    for (const { x, y, power, place } of spots) {
      s.g.beginPath()
      s.g.arc(x, y, s.unit * (4 + 13 * power), 0, TURN)
      s.g.fillStyle = s.colors.ground
      s.g.fill()
      s.glow(x, y, s.unit * (10 + 34 * power), place, power * 0.9)
      s.ring(x, y, s.unit * (4 + 13 * power), -1, 0.9, 1.1)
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
        s.stroke(bar / phrase, 0.3 * lit, 0.5)
      }
      const stars = track.data.notes.filter(([at]) => at >= start && at < end).map(([at, until, midi]): readonly [Point, number, number, number] => {
        const bar = track.bar(at) - index * phrase
        const angle = (bar % 1) * TURN + index
        const reach = orbit * (0.4 + Math.floor(bar) * 0.2)
        return [[cx + Math.cos(angle) * reach + noise(midi, 2) * s.unit * 5, cy + Math.sin(angle) * reach * 0.65 - (track.height(midi) - 0.5) * orbit * 0.35], at, until - at, midi]
      })
      s.trace(stars.filter(([, at]) => at <= t).slice(-40).map(([point]) => point))
      s.add(() => s.stroke(0.6, 0.34 * lit, 0.55))
      for (const [point, at, held, midi] of stars) {
        const fresh = at <= t ? Math.exp(-(t - at) * 1.8) : 0
        if (fresh > 0.03) s.glow(...point, s.unit * (8 + 20 * fresh), pitchClass(midi) / 11, fresh)
        s.disc(...point, s.unit * clamp(0.7 + held * 1.2, 0.7, 2.6), at <= t ? pitchClass(midi) / 11 : -1, at <= t ? Math.max(lit, 0.4) : 0.25)
      }
      const power = index === now ? track.loud(t) : 0.12
      s.glow(cx, cy, s.side * (0.05 + 0.22 * power), 0.85, lit)
      s.disc(cx, cy, s.unit * (1.6 + 4 * power), -1, lit)
      if (index === now) s.label(cx + orbit * 0.2, cy - orbit * 0.62, `${index + 1} / ${phrases}`)
    })
    const top = track.sounding(t)[0]
    if (top) s.label(s.width * 0.95, s.height * 0.94, noteName(top[2]), 'right')
  }
}
