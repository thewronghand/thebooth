import { FONT_FAMILY } from '../look'
import type { Drawing, Point, Stage } from './stage'
import { BEATS, chance, clamp, className, mix, noise, pitchClass, smooth, type Track } from './track'

const TURN = Math.PI * 2

export function starwords(track: Track): Drawing {
  return (s, t) => {
    const { g } = s
    const heat = track.loud(t)
    const [cx, cy] = [s.width * (0.46 + 0.07 * Math.sin(t * 0.21)), s.height * (0.46 + 0.06 * Math.cos(t * 0.17))]
    const reach = Math.max(s.width, s.height) * (0.5 + 0.4 * heat + 0.05 * track.strike(t, 0))
    g.fillStyle = s.color(0.05)
    g.fillRect(0, 0, s.width, s.height)
    g.save()
    g.translate(cx, cy)
    g.rotate(-0.4 + 0.1 * Math.sin(t * 0.13))
    g.scale(1.3, 0.85)
    const shade = g.createRadialGradient(0, 0, 0, 0, 0, reach)
    shade.addColorStop(0, s.color(-1, 0.95)); shade.addColorStop(0.2, s.color(0.98)); shade.addColorStop(0.45, s.color(0.7)); shade.addColorStop(0.72, s.color(0.4)); shade.addColorStop(1, s.color(0.05, 0))
    g.fillStyle = shade
    g.fillRect(-reach * 2, -reach * 2, reach * 4, reach * 4)
    g.restore()
    const grains = s.roomy ? 1500 : 500
    const tick = Math.floor(t * 10)
    for (let index = 0; index < grains; index++) {
      const [x, y] = [chance(index + tick * 3.7) * s.width, chance(index * 1.3 + tick * 5.1) * s.height]
      g.fillStyle = index % 2 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.10)'
      g.fillRect(x, y, s.unit * 0.9, s.unit * 0.9)
    }
    const words = track.line(t)
    if (words.length === 0) return
    const seed = words[0][3]
    const spots = words.map((_, index): Point => {
      const part = words.length === 1 ? 0.5 : index / (words.length - 1)
      return [s.width * mix(0.14, 0.74, part), s.height * (0.5 + 0.26 * Math.sin(part * 3.4 + seed * 1.7) + 0.05 * noise(index * 3 + seed, 8))]
    })
    s.trace(spots)
    g.strokeStyle = s.colors.ground
    g.globalAlpha = 0.4
    g.lineWidth = s.unit * 0.6
    g.stroke()
    words.forEach(([start, , text], index) => {
      const seen = smooth((t - start + 0.15) / 0.3)
      const [x, y] = spots[index]
      const size = s.unit * (3 + 5 * Math.max(0, 1 - Math.abs(t - start) * 2.5))
      g.globalAlpha = 0.25 + 0.75 * seen
      g.fillStyle = s.colors.ground
      g.beginPath()
      for (let ray = 0; ray < 8; ray++) g.lineTo(x + Math.cos(ray * TURN / 8) * size * (ray % 2 ? 0.28 : 1), y + Math.sin(ray * TURN / 8) * size * (ray % 2 ? 0.28 : 1))
      g.fill()
      g.font = `700 ${s.unit * (s.roomy ? 11 : 15)}px "${FONT_FAMILY}", monospace`
      g.textAlign = 'left'
      g.textBaseline = 'middle'
      g.fillText(text, x + s.unit * 8, y)
    })
    g.globalAlpha = 1
  }
}

interface Berry { x: number; y: number; radius: number; turn: number; ripe: number; alpha: number }

function berry(s: Stage, { x, y, radius, turn, ripe, alpha }: Berry): void {
  const { g } = s
  g.globalAlpha = alpha
  const skin = g.createRadialGradient(x - radius * 0.32, y - radius * 0.38, radius * 0.05, x, y, radius)
  skin.addColorStop(0, s.color(clamp(ripe + 0.35))); skin.addColorStop(0.5, s.color(ripe)); skin.addColorStop(0.88, s.color(ripe * 0.3)); skin.addColorStop(1, s.color(0))
  g.beginPath(); g.arc(x, y, radius, 0, TURN); g.fillStyle = skin; g.fill()
  const bloom = g.createRadialGradient(x - radius * 0.25, y + radius * 0.1, radius * 0.2, x, y, radius * 0.98)
  bloom.addColorStop(0, s.color(-1, 0)); bloom.addColorStop(0.7, s.color(-1, 0.09)); bloom.addColorStop(0.92, s.color(-1, 0.26)); bloom.addColorStop(1, s.color(-1, 0))
  g.fillStyle = bloom; g.fill()
  g.save()
  g.beginPath(); g.arc(x, y, radius * 0.98, 0, TURN); g.clip()
  for (let speck = 0; speck < 46; speck++) {
    const [angle, far] = [chance(speck + turn) * TURN, Math.sqrt(chance(speck * 2 + turn)) * radius]
    s.disc(x + Math.cos(angle) * far, y + Math.sin(angle) * far, radius * 0.05 * chance(speck + 3), -1, 0.1 * alpha)
  }
  g.restore()
  const [cx, cy] = [x + Math.cos(turn) * radius * 0.3, y + Math.sin(turn) * radius * 0.3]
  const crown = (outer: number, inner: number): void => {
    g.beginPath()
    for (let point = 0; point < 10; point++) {
      const angle = turn + point * TURN / 10
      const far = radius * (point % 2 ? inner : outer)
      g.lineTo(cx + Math.cos(angle) * far, cy + Math.sin(angle) * far)
    }
    g.closePath()
  }
  crown(0.42, 0.24); g.fillStyle = s.color(clamp(ripe + 0.2)); g.fill()
  crown(0.33, 0.15); g.fillStyle = s.color(0); g.fill()
  const hollow = g.createRadialGradient(cx, cy, 0, cx, cy, radius * 0.2)
  hollow.addColorStop(0, 'rgba(0,0,0,0.75)'); hollow.addColorStop(1, 'rgba(0,0,0,0)')
  g.beginPath(); g.arc(cx, cy, radius * 0.2, 0, TURN); g.fillStyle = hollow; g.fill()
  s.glow(x - radius * 0.38, y - radius * 0.44, radius * 0.42, -1, 0.5 * alpha)
  g.globalAlpha = 1
}

export function berries(track: Track): Drawing {
  const half = 2
  return (s, t) => {
    const now = track.bar(t) * BEATS / half
    const count = s.roomy ? 9 : 7
    s.glow(s.x, s.y, s.side * 0.6, 0.35, 0.18 + 0.2 * track.loud(t))
    const size = s.side * 0.135
    for (let index = 0; index < count; index++) {
      const turn = Math.floor((now - index) / count) * count + index
      if (turn < 0) continue
      const [from, to] = [track.timeOfBar(turn * half / BEATS), track.timeOfBar((turn + 1) * half / BEATS)]
      const leaving = smooth((now - turn - count + 0.6) / 0.6)
      const strongest = track.hits(from - 0.03, to - 0.03).reduce<readonly [number, number, number] | null>((best, hit) => best && best[2] >= hit[2] ? best : hit, null)
      const at = strongest?.[0] ?? from
      if (at > t) continue
      const seed = turn
      const angle = index * 2.399963
      const far = Math.sqrt(index + 0.3) * size * 0.98
      const age = t - at
      const grown = 1 + 0.22 * Math.exp(-age * 5) * Math.cos(age * 16) - Math.exp(-age * 11)
      const wide = clamp(s.width / s.height, 1, 1.7)
      const x = s.x + Math.cos(angle) * far * wide + s.unit * 2 * noise(t * 0.4 + seed, 1)
      const y = s.y + Math.sin(angle) * far * 0.86 + s.unit * 2 * noise(t * 0.4 + seed, 2) + leaving * s.height * (0.4 + 0.6 * chance(seed))
      const radius = size * (0.72 + 0.5 * (strongest?.[2] ?? 0.2)) * Math.max(0, grown) * (1 + 0.05 * track.strike(t, 0))
      berry(s, { x, y, radius, turn: chance(seed) * TURN, ripe: 0.3 + 0.4 * chance(seed + 7), alpha: 1 - leaving })
    }
  }
}

export function roots(track: Track): Drawing {
  const { notes } = track.data
  const pitches = [...new Set(notes.map(([, , midi]) => Math.round(midi)))].sort((a, b) => a - b)
  const home = new Map(pitches.map((midi, index) => {
    const angle = index * 2.399963 + 0.8
    const far = Math.sqrt((index + 0.5) / pitches.length)
    return [midi, [Math.cos(angle) * far, Math.sin(angle) * far] as const]
  }))
  return (s, t) => {
    const now = track.latest(t)
    const held = new Map<number, number>()
    for (let index = 0; index <= now; index++) {
      const [start, end, midi] = notes[index]
      held.set(Math.round(midi), (held.get(Math.round(midi)) ?? 0) + Math.min(end, t) - start)
    }
    const most = Math.max(0.1, ...held.values())
    const spot = (midi: number): Point => {
      const [x, y] = home.get(Math.round(midi)) ?? [0, 0]
      return [s.x + x * s.width * 0.41 + noise(t * 0.25 + midi, 3) * s.unit * 3, s.y + y * s.height * 0.41 + noise(t * 0.25 + midi, 4) * s.unit * 3]
    }
    s.g.lineCap = 'round'
    s.add(() => {
      for (let index = Math.max(1, now - 90); index <= now; index++) {
        const [start, , midi] = notes[index]
        const [from, to] = [spot(notes[index - 1][2]), spot(midi)]
        const grown = smooth((t - start) / 0.25)
        const bow = (chance(index) - 0.5) * 0.5
        const middle: Point = [(from[0] + to[0]) / 2 + (to[1] - from[1]) * bow, (from[1] + to[1]) / 2 - (to[0] - from[0]) * bow]
        const points: Point[] = Array.from({ length: 10 }, (_, step) => {
          const part = step / 9 * grown
          return [mix(mix(from[0], middle[0], part), mix(middle[0], to[0], part), part), mix(mix(from[1], middle[1], part), mix(middle[1], to[1], part), part)]
        })
        s.bend(points)
        const fresh = Math.exp(-(t - start) * 1.1)
        s.stroke(0.25 + 0.4 * fresh, 0.1 + 0.6 * fresh, 0.7 + 2.6 * fresh)
      }
      for (const [at, kind, strength] of track.hits(t - 6, t)) {
        const seed = at * 13.1
        const from = spot(notes[Math.max(0, track.latest(at))][2])
        const age = t - at
        const points: Point[] = [from]
        let [x, y, angle] = [from[0], from[1], chance(seed) * TURN]
        for (let step = 0; step < 9 * smooth(age / 0.5); step++) {
          angle += noise(step * 0.8 + seed, kind) * 0.8
          x += Math.cos(angle) * s.unit * (2.5 + 3 * strength); y += Math.sin(angle) * s.unit * (2.5 + 3 * strength)
          points.push([x, y])
        }
        s.bend(points)
        s.stroke([0.95, 0.75, 0.55][kind], 0.75 * (1 - age / 6), 0.8)
        s.disc(x, y, s.unit * 1.1, -1, 0.9 * (1 - age / 6))
      }
    })
    const playing = new Set(track.sounding(t).map(([, , midi]) => Math.round(midi)))
    for (const midi of pitches) {
      const [x, y] = spot(midi)
      const part = Math.sqrt((held.get(midi) ?? 0) / most)
      const radius = s.unit * (1.6 + 10 * part)
      const live = playing.has(midi)
      if (live) { s.glow(x, y, radius * 3.4, 0.3, 0.9); s.ring(x, y, radius + s.unit * 3, -1, 0.9, 1) }
      const shade = s.g.createRadialGradient(x - radius * 0.3, y - radius * 0.35, 0, x, y, radius)
      shade.addColorStop(0, s.color(live ? -1 : 0.35)); shade.addColorStop(1, s.color(0.12))
      s.g.beginPath(); s.g.arc(x, y, radius, 0, TURN); s.g.fillStyle = shade; s.g.fill()
      if (radius > s.unit * 7) s.text(x, y, className(pitchClass(midi)), 0, 1, { size: 6.5, align: 'center', bold: true })
    }
  }
}

export interface Field { columns: number; rows: number; values: Float32Array }

export function contour({ columns, rows, values }: Field, level: number, place: (column: number, row: number) => Point): readonly (readonly [Point, Point])[] {
  const lines: (readonly [Point, Point])[] = []
  for (let row = 0; row < rows - 1; row++) {
    for (let column = 0; column < columns - 1; column++) {
      const spot = row * columns + column
      const [a, b, c, d] = [values[spot], values[spot + 1], values[spot + columns + 1], values[spot + columns]]
      const kind = (a > level ? 1 : 0) | (b > level ? 2 : 0) | (c > level ? 4 : 0) | (d > level ? 8 : 0)
      if (kind === 0 || kind === 15) continue
      const cut = (from: number, to: number) => (level - from) / (to - from)
      const cross: Point[] = []
      if ((a > level) !== (b > level)) cross.push(place(column + cut(a, b), row))
      if ((b > level) !== (c > level)) cross.push(place(column + 1, row + cut(b, c)))
      if ((c > level) !== (d > level)) cross.push(place(column + 1 - cut(c, d), row + 1))
      if ((d > level) !== (a > level)) cross.push(place(column, row + 1 - cut(d, a)))
      for (let index = 0; index + 1 < cross.length; index += 2) lines.push([cross[index], cross[index + 1]])
    }
  }
  return lines
}

export function strokeContour(s: Stage, lines: readonly (readonly [Point, Point])[]): void {
  s.g.beginPath()
  for (const [from, to] of lines) { s.g.moveTo(...from); s.g.lineTo(...to) }
}

export function form(track: Track): Drawing {
  return (s, t) => {
    const columns = s.roomy ? 84 : 48
    const rows = Math.max(12, Math.round(columns * s.height / s.width))
    const points = track.hits(t - 5, t).map(([at, kind, strength]) => {
      const age = t - at
      return {
        x: (0.22 + 0.28 * kind + 0.18 * (chance(at * 7.7) - 0.5)) * columns, y: (0.5 + 0.6 * (chance(at * 3.1) - 0.5)) * rows,
        power: (0.4 + strength) * smooth(age / 0.12) * (1 - age / 5), size: columns * (0.075 + 0.05 * strength)
      }
    })
    for (let band = 0; band < 12; band++) {
      const place = (band + 0.5) / 12
      points.push({ x: (0.18 + 0.64 * place) * columns, y: (0.5 + 0.12 * noise(t * 0.5 + band, 6)) * rows, power: 0.35 + 1.3 * track.level(t, place), size: columns * 0.075 })
    }
    const values = new Float32Array(columns * rows)
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        let sum = 0
        for (const { x, y, power, size } of points) sum += power * Math.exp(-((column - x) ** 2 + (row - y) ** 2) / (size * size))
        const edge = Math.min(column, row, columns - 1 - column, rows - 1 - row)
        values[row * columns + column] = 3.3 * (1 - Math.exp(-sum / 2.4)) * smooth(edge / 6)
      }
    }
    const [wide, tall] = [s.width / (columns - 1), s.height / (rows - 1)]
    const place = (column: number, row: number): Point => [column * wide, row * tall]
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const value = values[row * columns + column]
        if (value <= 0.6) continue
        const [x0, y0] = [Math.round((column - 0.5) * wide), Math.round((row - 0.5) * tall)]
        s.bar(x0, y0, Math.round((column + 0.5) * wide) - x0, Math.round((row + 0.5) * tall) - y0, clamp((value - 0.6) / 2.4), 0.3 + 0.25 * clamp(value / 3))
      }
    }
    const field = { columns, rows, values }
    for (let level = 9; level >= 1; level--) {
      strokeContour(s, contour(field, 0.6 + level * 0.28, place))
      s.add(() => s.stroke(level / 9, 0.55, 0.7))
    }
    strokeContour(s, contour(field, 0.6, place))
    s.neon(0.85, 1, 1.6)
    for (const { x, y, power } of points) if (power > 0.55) s.disc(...place(x, y), s.unit * 1.1, -1, clamp(power))
  }
}
