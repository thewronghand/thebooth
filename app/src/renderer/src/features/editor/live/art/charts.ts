import type { Drawing } from './stage'
import { clamp, noteName, pitchClass, type Track } from './track'

const DOT_GAP = 0.12

export function halftone(track: Track): Drawing {
  return (s, t) => {
    const columns = Math.round(s.width / s.unit / (s.roomy ? 4.6 : 7))
    const rows = Math.round(s.height / s.unit / (s.roomy ? 4.6 : 7))
    const [wide, tall] = [s.width * 0.94 / columns, s.height * 0.94 / rows]
    const newest = Math.floor(t / DOT_GAP)
    const slide = t / DOT_GAP - newest
    for (let row = 0; row < rows; row++) {
      const back = rows - 1 - row
      const at = back === 0 ? t : (newest - back + 1) * DOT_GAP
      const y = s.height * 0.03 + tall * (row + 0.5 - (back === 0 ? 0 : slide))
      const fresh = Math.exp(-(back + slide) * 0.35)
      const stagger = (newest - back) % 2 ? 0.25 : -0.25
      for (let column = 0; column < columns; column++) {
        const level = track.level(at, (column + 0.5) / columns)
        const x = s.width * 0.03 + wide * (column + 0.5 + stagger)
        s.disc(x, y, Math.min(wide, tall) * (0.1 + 0.52 * Math.sqrt(level)), clamp(level * 1.35), (0.3 + 0.6 * level + 0.3 * fresh) * clamp((row + 1 - slide) / 4))
      }
    }
    const y = s.height * 0.97
    const shade = s.g.createLinearGradient(0, y - s.unit * 16, 0, y)
    shade.addColorStop(0, s.color(0.9, 0)); shade.addColorStop(1, s.color(0.9, 0.35))
    s.add(() => { s.g.fillStyle = shade; s.g.fillRect(0, y - s.unit * 16, s.width, s.unit * 16) })
    s.line([s.width * 0.03, y], [s.width * 0.97, y], -1, 0.9, 0.9)
  }
}

export function census(track: Track): Drawing {
  return (s, t) => {
    const [columns, rows] = [s.roomy ? 32 : 18, Math.max(6, Math.round((s.roomy ? 32 : 18) * s.height / s.width))]
    const [left, top] = [s.width * 0.06, s.height * 0.05]
    const [wide, tall] = [s.width * 0.89 / columns, s.height * 0.88 / rows]
    const counts = new Map<number, { count: number; last: number; pitch: number }>()
    let most = 1
    for (let index = 0; index <= track.latest(t); index++) {
      const [start, end, midi] = track.data.notes[index]
      const row = rows - 1 - Math.min(rows - 1, Math.floor(track.height(midi) * rows))
      const [from, to] = [Math.floor((track.bar(start) % 4) / 4 * columns), Math.floor((track.bar(Math.min(end, t) - 0.02) % 4) / 4 * columns)]
      for (let column = from; column <= Math.max(from, to) && column < columns; column++) {
        const key = row * columns + column
        const found = counts.get(key)
        const count = (found?.count ?? 0) + 1
        most = Math.max(most, count)
        counts.set(key, { count, last: start, pitch: midi })
      }
    }
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const [x, y] = [left + column * wide, top + row * tall]
        const cell = counts.get(row * columns + column)
        if (!cell) { s.bar(x + wide * 0.44, y + tall * 0.44, wide * 0.12, tall * 0.12, -1, 0.3); continue }
        const fresh = Math.exp(-(t - cell.last) * 1.6)
        const part = cell.count / most
        s.bar(x + s.unit * 0.4, y + s.unit * 0.4, wide - s.unit * 0.8, tall - s.unit * 0.8, 0.1 + 0.55 * part, 0.35 + 0.65 * part)
        s.g.beginPath()
        for (let hatch = 1; hatch <= Math.min(5, cell.count); hatch++) {
          const part2 = hatch / (Math.min(5, cell.count) + 1)
          s.g.moveTo(x + wide * part2, y + s.unit * 0.8); s.g.lineTo(x + s.unit * 0.8, y + tall * part2)
        }
        s.stroke(0.95, 0.5, 0.5)
        if (fresh > 0.05) {
          s.glow(x + wide / 2, y + tall / 2, wide * 2.2, 0.95, fresh)
          s.bar(x, y, wide, tall, -1, fresh * 0.85)
        }
      }
    }
    const at = left + (track.bar(t) % 4) / 4 * columns * wide
    s.line([at, top - s.unit * 2], [at, top + rows * tall + s.unit * 2], -1, 0.85, 0.9)
    for (let bar = 0; bar < 4; bar++) s.label(left + bar / 4 * columns * wide, top + rows * tall + s.unit * 6, String(bar + 1))
    for (let midi = Math.ceil(track.low); midi < track.high; midi++) if (pitchClass(midi) === 0) s.label(left - s.unit * 2, top + rows * tall * (1 - track.height(midi)), noteName(midi), 'right')
  }
}
