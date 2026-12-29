import { contour, strokeContour } from './future'
import type { Drawing, Point } from './stage'
import { chance, clamp, mix, noise, noteName, smooth, type Track } from './track'

export function isobar(track: Track): Drawing {
  return (s, t) => {
    const columns = s.roomy ? 88 : 46
    const rows = Math.max(12, Math.round(columns * s.height / s.width))
    const centres = [0.03, 0.12, 0.25, 0.4, 0.55, 0.7, 0.85, 0.98].map((place, index) => ({
      x: 0.5 + 0.42 * Math.sin(index * 2.4 + t * 0.07) + 0.04 * noise(t * 0.3, index), y: 0.5 + 0.4 * Math.cos(index * 1.9 + 0.6 + t * 0.06),
      power: (index % 2 ? 1 : -1) * (0.45 + 1.5 * track.level(t, place)), size: 0.32 - 0.14 * place
    }))
    const values = new Float32Array(columns * rows)
    const ratio = s.width / s.height
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const [u, v] = [column / (columns - 1), row / (rows - 1)]
        let sum = 0.12 * noise(u * 3 + t * 0.1, 20) * noise(v * 3, 21)
        for (const { x, y, power, size } of centres) sum += power * Math.exp(-(((u - x) * ratio) ** 2 + (v - y) ** 2) / (size * size))
        values[row * columns + column] = sum
      }
    }
    const [wide, tall] = [s.width / (columns - 1), s.height / (rows - 1)]
    for (let dot = 0; dot < (s.roomy ? 2600 : 800); dot++) {
      const [u, v] = [chance(dot), chance(dot + 5000)]
      const value = values[Math.floor(v * (rows - 1)) * columns + Math.floor(u * (columns - 1))]
      if (Math.abs(value) * 1.1 > chance(dot + 900)) s.disc(u * s.width, v * s.height, s.unit * 0.55, value > 0 ? 0.95 : 0.15, 0.7)
    }
    for (let level = -12; level <= 12; level++) {
      strokeContour(s, contour({ columns, rows, values }, level * 0.13 + 0.005, (column, row) => [column * wide, row * tall]))
      s.stroke(level === 0 ? -1 : level > 0 ? mix(0.7, 1, level / 12) : mix(0.35, 0, -level / 12), level === 0 ? 0.35 : 0.4 + 0.05 * Math.abs(level), level % 4 === 0 ? 1.2 : 0.6)
    }
    const peaks: { px: number; py: number; value: number }[] = []
    for (let row = 3; row < rows - 3; row++) {
      for (let column = 3; column < columns - 3; column++) {
        const value = values[row * columns + column]
        if (Math.abs(value) < 0.5) continue
        const around = [-1, 1, -columns, columns, -columns - 1, columns + 1, 1 - columns, columns - 1].map((step) => values[row * columns + column + step] * Math.sign(value))
        if (Math.max(...around) < Math.abs(value)) peaks.push({ px: column * wide, py: row * tall, value })
      }
    }
    for (const { px, py, value } of peaks) {
      const strong = Math.min(1.6, Math.abs(value))
      s.glow(px, py, s.unit * 26 * strong, value > 0 ? 0.95 : 0.15, 0.6)
      s.text(px, py, value > 0 ? 'H' : 'L', -1, 1, { size: 9 + 5 * strong, align: 'center', bold: true })
      if (s.roomy) s.text(px, py + s.unit * 11, String(Math.round(1013 + value * 14)), -1, 0.7, { size: 6, align: 'center' })
    }
  }
}

export function tally(track: Track): Drawing {
  const window = 5
  return (s, t) => {
    const [left, now] = [s.width * 0.03, s.width * 0.42]
    const x = (at: number) => now + (at - t) / window * (now - left)
    const y = (midi: number) => mix(s.height * 0.78, s.height * 0.08, track.height(midi))
    const end = t + window * (s.width - now) / (now - left)
    for (let bar = Math.ceil(track.bar(t - window)); bar < track.bar(end); bar++) {
      const at = x(track.timeOfBar(bar))
      s.line([at, s.height * 0.04], [at, s.height * 0.95], -1, 0.17, 0.5)
      s.label(at + s.unit * 2.5, s.height * 0.05, String(bar + 1))
    }
    const shade = s.g.createLinearGradient(now - s.unit * 22, 0, now, 0)
    shade.addColorStop(0, s.color(0.3, 0)); shade.addColorStop(1, s.color(0.3, 0.6))
    s.g.fillStyle = shade
    s.g.fillRect(now - s.unit * 22, 0, s.unit * 22, s.height)
    s.line([now, 0], [now, s.height], -1, 0.9, 1)
    s.g.lineCap = 'butt'
    for (const [start, stop, midi] of track.within(t - window, end)) {
      const [x0, x1, row] = [x(start), x(stop), y(midi)]
      const place = track.height(midi) > 0.45 ? 0.95 : 0.25
      const box = s.unit * 2.4
      if (start > t) {
        s.g.strokeStyle = s.color(-1, 0.32); s.g.lineWidth = s.unit * 0.6
        s.g.strokeRect(x0 - box / 2, row - box / 2, box, box)
        s.line([x0 + box / 2, row], [x1, row], -1, 0.22, 0.6)
        continue
      }
      const age = clamp((t - start) / window)
      const hit = Math.exp(-(t - start) * 5)
      s.line([x0, row], [Math.min(x1, now), row], place, 1 - age * 0.55, 1.6)
      const size = box * (1.25 + hit * 1.6)
      s.bar(x0 - size / 2, row - size / 2, size, size, place, 1 - age * 0.45)
      if (hit > 0.05) { s.glow(x0, row, s.unit * 24 * hit, place, hit); s.ring(x0, row, s.unit * (3 + 14 * (1 - hit)), -1, hit, 0.8) }
    }
    for (const [at, kind, strength] of track.hits(t - window, end)) {
      const row = s.height * (0.93 - kind * 0.045)
      if (at > t) { s.ring(x(at), row, s.unit * (0.8 + 1.4 * strength), -1, 0.3, 0.5); continue }
      s.disc(x(at), row, s.unit * (0.8 + 1.4 * strength + 3 * Math.exp(-(t - at) * 7)), [0.1, 0.5, 0.9][kind], 0.95)
    }
  }
}

export function fieldNote(track: Track): Drawing {
  return (s, t) => {
    const areas = 9
    const dots = s.roomy ? 520 : 170
    const y = (place: number) => mix(s.height * 0.9, s.height * 0.09, place)
    const centres: Point[] = []
    for (let line = 0; line < 6; line++) {
      const row = y(line / 5)
      s.line([s.width * 0.07, row], [s.width * 0.96, row], -1, 0.08, 0.5)
      s.label(s.width * 0.055, row, ['50', '150', '450', '1.3k', '4k', '12k'][line], 'right')
    }
    s.line([s.x, s.height * 0.05], [s.x, s.height * 0.94], -1, 0.1, 0.5)
    for (let area = 0; area < areas; area++) {
      const place = (area + 0.5) / areas
      const level = track.level(t, place)
      const drift = noise(t * 0.22 + area * 3, 9)
      const cx = s.x + clamp(track.pan(t, place) * 0.9 + drift * 0.75, -1, 1) * s.width * 0.37
      const cy = y(place) + s.unit * 7 * noise(t * 0.3 + area, 10)
      centres.push([cx, cy])
      const [rx, ry] = [s.width * (0.05 + 0.14 * level), s.height * (0.03 + 0.085 * level)]
      s.glow(cx, cy, rx * 1.7, place, 0.45 * level)
      for (let dot = 0; dot < dots; dot++) {
        const seed = dot + area * 977
        const [angle, far] = [chance(seed) * Math.PI * 2 + t * 0.05, Math.sqrt(-Math.log(1 - 0.985 * chance(seed + 0.5))) * 0.72]
        const shown = smooth((level * 1.7 - chance(seed + 40)) * 5)
        if (shown <= 0) continue
        const jitter = 1 + 0.12 * noise(t * 2 + seed, 11)
        const size = s.unit * (0.4 + 1.5 * chance(seed + 9) ** 2 * (1.4 - Math.min(1.2, far)))
        s.disc(cx + Math.cos(angle) * far * rx * jitter, cy + Math.sin(angle) * far * ry * jitter, size, clamp(place + 0.14 * (chance(seed + 3) - 0.5)), shown)
      }
    }
    s.bend(centres)
    s.g.setLineDash([s.unit * 1.5, s.unit * 2.5]); s.stroke(-1, 0.45, 0.6); s.g.setLineDash([])
    let best = 0
    for (let area = 1; area < areas; area++) if (track.level(t, (area + 0.5) / areas) > track.level(t, (best + 0.5) / areas)) best = area
    const [bx, by] = centres[best]
    s.ring(bx, by, s.unit * 5, -1, 0.95, 0.9)
    s.line([bx + s.unit * 5, by], [bx + s.unit * 14, by - s.unit * 8], -1, 0.8, 0.7)
    s.label(bx + s.unit * 16, by - s.unit * 9, `${Math.round(50 * 240 ** ((best + 0.5) / areas))} Hz`, 'left', 0.95)
    const top = track.sounding(t)[0]
    if (top) s.label(s.width * 0.96, s.height * 0.95, noteName(top[2]), 'right')
  }
}
