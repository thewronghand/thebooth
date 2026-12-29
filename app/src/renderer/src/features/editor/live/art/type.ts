import { FONT_FAMILY } from '../look'
import type { Drawing } from './stage'
import { chance, smooth, type Track } from './track'

const TURN = Math.PI * 2
const LEAVING = 1.3
const MOST_ROWS = 3

export function scatter(track: Track): Drawing {
  const lines = new Map<number, { text: string; start: number; end: number }>()
  for (const [start, end, text, line] of track.data.words) {
    const found = lines.get(line)
    lines.set(line, found ? { text: `${found.text} ${text}`, start: found.start, end } : { text, start, end })
  }
  const all = [...lines.values()]
  const longest = Math.max(1, ...all.map(({ text }) => [...text].length))
  return (s, t) => {
    const rows = s.roomy ? 5 : 3
    const tall = s.height * 0.84 / rows
    const size = Math.min(tall / s.unit * 0.6, s.width * 0.9 / longest / s.unit, 30)
    all.forEach(({ text, start, end }, line) => {
      const arrives = Math.max(all[line - rows + 1]?.end ?? 0, start - 7)
      if (t < arrives || t > end + LEAVING) return
      const letters = [...text]
      const y = s.height * 0.08 + tall * (line % rows + 0.5)
      const heading = line % 2 ? 1 : -1
      const sung = t >= start
      letters.forEach((letter, index) => {
        if (letter === ' ') return
        const late = chance(index * 3 + line * 11) * 0.35
        const [come, go] = [1 - smooth((t - arrives - late) / 0.9), smooth((t - end - late) / 0.9)]
        const away = Math.max(come, go)
        const offset = (index - (letters.length - 1) / 2) * size * s.unit
        const x = s.x + offset * (1 + 2.2 * away) + (come > go ? heading : -heading) * away * s.width * 0.5
        const level = track.level(t, index / letters.length)
        const lift = -level * s.unit * 5 * (1 - away) * (sung ? 1 : 0.3)
        const [place, weight] = [chance(index + line * 3), (1 - away) * (sung ? 1 : 0.42)]
        for (let ghost = 3; ghost > 0; ghost--) if (away > 0.03) s.text(x + (come > go ? heading : -heading) * ghost * away * s.unit * 9, y + lift, letter, place, 0.22 * (1 - away), { size, align: 'center', bold: true })
        s.text(x, y + lift, letter, sung && level > 0.45 ? -1 : place, weight, { size, align: 'center', bold: true })
      })
    })
  }
}

function balanced(words: readonly string[]): string[] {
  const target = Math.max(4, Math.ceil(words.join(' ').length / MOST_ROWS))
  return words.reduce<string[]>((rows, word) => {
    const last = rows[rows.length - 1]
    if (last === undefined || (last.length + word.length + 1 > target && rows.length < MOST_ROWS)) return [...rows, word]
    return [...rows.slice(0, -1), `${last} ${word}`]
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
        image.data[spot + 3] = ink[(sy * sheet + sx) * 4 + 3] * (0.95 - 0.35 * part)
      }
    }
    g.putImageData(image, 0, 0)
    return lens
  }
  return (s, t) => {
    const { g } = s
    const words = track.line(t).map(([, , text]) => text)
    const canvas = letter(s, words.length > 0 ? balanced(words) : ['♪'])
    const radius = s.side * 0.47
    const inner = radius * (0.62 + 0.05 * track.strike(t, 0, 4))
    const sway = [Math.sin(t * 0.7) * 0.025, Math.cos(t * 0.53) * 0.025]
    const glass = g.createRadialGradient(s.x, s.y, inner * 0.6, s.x, s.y, radius)
    glass.addColorStop(0, s.color(0.2, 0.05)); glass.addColorStop(0.7, s.color(0.4, 0.2)); glass.addColorStop(0.93, s.color(0.7, 0.4)); glass.addColorStop(1, s.color(0.9, 0.1))
    s.disc(s.x, s.y, radius, 0, 0.4)
    g.beginPath(); g.arc(s.x, s.y, radius, 0, TURN); g.fillStyle = glass; g.fill()
    const size = Math.min(320, Math.ceil(radius * 2))
    const bent = warp(size, inner / radius, sway, (angle) => 0.12 * Math.sin(angle * 5 + t * 1.6) * (0.3 + track.level(t, angle / TURN + 0.5)), s.white)
    if (bent) g.drawImage(bent, s.x - radius, s.y - radius, radius * 2, radius * 2)
    g.save()
    g.beginPath(); g.arc(s.x, s.y, inner, 0, TURN); g.clip()
    g.fillStyle = s.colors.ground; g.fillRect(0, 0, s.width, s.height)
    s.glow(s.x - inner * 0.4, s.y - inner * 0.5, inner * 1.4, 0.4, 0.3)
    const zoom = inner * 1.75
    g.drawImage(canvas, s.x - zoom / 2 + sway[0] * zoom, s.y - zoom / 2 + sway[1] * zoom, zoom, zoom)
    g.restore()
    s.ring(s.x, s.y, inner, -1, 1, 1.6)
    s.ring(s.x, s.y, radius, -1, 0.9, 1.4)
    g.lineCap = 'round'
    g.beginPath(); g.arc(s.x, s.y, radius * 0.93, -2.5, -1.7); s.stroke(-1, 0.6, 3)
    g.beginPath(); g.arc(s.x, s.y, radius * 0.93, 0.7, 1); s.stroke(-1, 0.35, 2)
  }
}
