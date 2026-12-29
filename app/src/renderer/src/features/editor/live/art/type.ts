import { FONT_FAMILY } from '../look'
import type { Drawing } from './stage'
import { chance, mix, noise, smooth, type Track } from './track'

const TURN = Math.PI * 2
const MOST_ROWS = 3

interface Turn { from: number; to: number; part: number; index: number }

function sings({ from, to, part, index }: Turn, moment: number): boolean {
  const sung = (moment - from) / part
  return moment < to && sung >= index && sung < index + 2
}

export function scatter(track: Track): Drawing {
  const all = track.lines.map(({ words, start }) => ({
    text: words.map(([, , text]) => text).join('').trimEnd(), start,
    turns: words.flatMap(([from, to, text]): Turn[] => {
      const long = [...text.trimEnd()].length
      return Array.from(text, (_, index) => ({ from, to, part: Math.max(0.01, to - from) / long, index }))
    })
  }))
  const longest = Math.max(1, ...all.map(({ text }) => [...text].length))
  return (s, t) => {
    const reach = s.roomy ? 4 : 2
    const gap = s.height / (reach * 2 + 1.4)
    const size = Math.min(gap / s.unit * 0.62, s.width * 0.8 / longest / s.unit)
    const now = all.reduce((sum, { start }, line) => line === 0 ? sum : sum + smooth((t - start + 0.5) / 0.7), 0)
    all.forEach(({ text, turns }, line) => {
      const away = Math.abs(line - now)
      if (away > reach + 0.6) return
      const letters = [...text]
      const loose = smooth((away - 0.35) / reach)
      const gaps = letters.map((_, index) => 0.35 + 2.2 * chance(index * 3 + line * 11) ** 2 + 0.25 * noise(t * 0.25 + index * 3 + line, 5))
      const total = gaps.reduce((sum, value) => sum + value, 0)
      let along = 0
      letters.forEach((letter, index) => {
        along += gaps[index]
        if (letter === ' ') return
        const x = mix(s.x + (index - (letters.length - 1) / 2) * size * s.unit, s.width * (0.04 + 0.92 * (along - gaps[index] / 2) / total), loose)
        const live = away < 0.5 && sings(turns[index], t)
        const lift = track.level(t, index / letters.length) * gap * 0.22
        s.text(x, s.y + (line - now) * gap - lift, letter, live ? s.accent : -1, (1 - 0.75 * loose) * smooth((reach + 0.6 - away) * 2), { size, align: 'center' })
      })
    })
  }
}

function balanced(words: readonly string[]): string[] {
  const target = Math.max(4, Math.ceil(words.join('').length / MOST_ROWS))
  return words.reduce<string[]>((rows, word) => {
    const last = rows[rows.length - 1]
    if (last === undefined || (last.length + word.length > target && rows.length < MOST_ROWS)) return [...rows, word]
    return [...rows.slice(0, -1), `${last}${word}`]
  }, [])
}

export function tumbler(track: Track): Drawing {
  const sheet = 300
  let lens: OffscreenCanvas | null = null
  let ink: Uint8ClampedArray | null = null
  let page: OffscreenCanvas | null = null
  let shown = ''
  const letter = (s: Parameters<Drawing>[0], rows: readonly string[]): OffscreenCanvas => {
    const canvas = page ?? new OffscreenCanvas(sheet, sheet)
    const key = `${rows.join('|')}${s.color(-1)}`
    if (key === shown) return canvas
    const g = canvas.getContext('2d')
    if (!g) return canvas
    g.clearRect(0, 0, sheet, sheet)
    g.textAlign = 'center'; g.textBaseline = 'middle'
    const longest = Math.max(1, ...rows.map((row) => row.length))
    const size = Math.min(72, sheet * 0.92 / longest, sheet * 0.8 / rows.length)
    g.font = `700 ${size}px "${FONT_FAMILY}", monospace`
    rows.forEach((row, index) => { g.fillStyle = s.color(-1); g.fillText(row, sheet / 2, sheet / 2 + (index - (rows.length - 1) / 2) * size * 1.2) })
    page = canvas; shown = key; ink = g.getImageData(0, 0, sheet, sheet).data
    return canvas
  }
  const warp = (size: number, hole: number, sway: readonly number[], ripple: (angle: number) => number, tint: readonly number[]): OffscreenCanvas | null => {
    lens ??= new OffscreenCanvas(size, size)
    if (lens.width !== size) { lens.width = size; lens.height = size }
    const g = lens.getContext('2d')
    if (!g || !ink) return null
    const image = g.createImageData(size, size)
    const waves = Float32Array.from({ length: 361 }, (_, degree) => ripple(degree / 360 * TURN - Math.PI))
    for (let row = 0; row < size; row++) {
      for (let column = 0; column < size; column++) {
        const [dx, dy] = [column / size * 2 - 1, row / size * 2 - 1]
        const far = Math.hypot(dx, dy)
        if (far <= hole || far >= 0.985) continue
        const part = (far - hole) / (0.985 - hole)
        const angle = Math.atan2(dy, dx)
        const turned = angle + waves[Math.round((angle + Math.PI) / TURN * 360)] * (1 + part)
        const source = 0.5 - 0.47 * part ** 0.8
        const sx = Math.round((0.5 + Math.cos(turned) * source + sway[0]) * sheet)
        const sy = Math.round((0.5 + Math.sin(turned) * source * 0.8 + sway[1]) * sheet)
        if (sx < 0 || sy < 0 || sx >= sheet || sy >= sheet) continue
        const spot = (row * size + column) * 4
        image.data.set(tint, spot)
        image.data[spot + 3] = ink[(sy * sheet + sx) * 4 + 3]
      }
    }
    g.putImageData(image, 0, 0)
    return lens
  }
  return (s, t) => {
    const { g } = s
    const words = track.line(t).map(([, , text]) => text)
    const canvas = letter(s, words.length > 0 ? balanced(words).map((row) => row.trimEnd()) : ['♪'])
    const radius = s.side * 0.47
    const inner = radius * (0.62 + 0.05 * track.strike(t, 0, 4))
    const sway = [Math.sin(t * 0.7) * 0.025, Math.cos(t * 0.53) * 0.025]
    const size = Math.min(420, Math.ceil(radius * 2))
    const bent = warp(size, inner / radius, sway, (angle) => 0.12 * Math.sin(angle * 5 + t * 1.6) * (0.3 + track.level(t, angle / TURN + 0.5)), s.white)
    if (bent) g.drawImage(bent, s.x - radius, s.y - radius, radius * 2, radius * 2)
    g.save()
    g.beginPath(); g.arc(s.x, s.y, inner, 0, TURN); g.clip()
    g.fillStyle = s.colors.ground; g.fillRect(0, 0, s.width, s.height)
    const zoom = inner * 1.55
    g.drawImage(canvas, s.x - zoom / 2 + sway[0] * zoom, s.y - zoom / 2 + sway[1] * zoom, zoom, zoom)
    g.restore()
    s.ring(s.x, s.y, inner, -1, 1, 0.9)
    s.ring(s.x, s.y, radius, -1, 1, 0.9)
  }
}
