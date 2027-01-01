import type { Native } from './craftCanvas'

const SURFACE_FAILED = '무늬를 만들지 못했습니다.'
const MOST_TILES = 256
const LEVELS = 10
const COLOR_STEP = 4
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
const BAYER_SIDE = 4
export const BAYER_CELL = 2
export const HALFTONE_PITCH = 6
const HATCHES = [[14, 0.8], [12, 0.9], [10, 1], [8, 1.1], [7, 1.2], [6, 1.4], [6, 1.9], [5, 1.9], [5, 2.3], [5, 2.7]] as const

export interface Grid { unit: number; device: number; origin: readonly [x: number, y: number] }
type Rgb = readonly [number, number, number]

export const bayerAt = (column: number, row: number): number => ((BAYER[(row & 3) * BAYER_SIDE + (column & 3)] ?? 0) + 0.5) / BAYER.length

const tiles = new Map<string, CanvasPattern>()

interface Tile { name: string; period: number; turn?: number; color: Rgb; level: number; draw: (g: Native, level: number) => void }

function tile({ g, grid }: { g: Native; grid: Grid }, { name, period, turn = 0, color, level, draw }: Tile): CanvasPattern {
  const { unit, device, origin: [x, y] } = grid
  const shade = color.map((value) => Math.min(255, Math.round(value / COLOR_STEP) * COLOR_STEP)).join(',')
  const key = [name, shade, level, unit, device, x, y].join('|')
  const known = tiles.get(key)
  if (known) return known
  if (tiles.size >= MOST_TILES) tiles.clear()
  const size = Math.max(1, Math.round(period * device))
  const image = new OffscreenCanvas(size, size)
  const sheet = image.getContext('2d')
  if (!sheet) throw new Error(SURFACE_FAILED)
  sheet.scale(size / period, size / period)
  sheet.fillStyle = `rgb(${shade})`
  sheet.strokeStyle = sheet.fillStyle
  draw(sheet, level)
  const pattern = g.createPattern(image, 'repeat')
  if (!pattern) throw new Error(SURFACE_FAILED)
  const scale = period / size * unit
  pattern.setTransform(new DOMMatrix().translateSelf(x, y).rotateSelf(turn).scaleSelf(scale, scale))
  tiles.set(key, pattern)
  return pattern
}

const levelOf = (tone: number): number => Math.min(LEVELS - 1, Math.max(0, Math.floor(tone * LEVELS)))

export function hatch(g: Native, grid: Grid, color: Rgb, tone: number): CanvasPattern {
  const level = levelOf(tone)
  const [period, width] = HATCHES[level]
  return tile({ g, grid }, {
    name: 'hatch', period, color, level,
    draw(sheet) {
      sheet.lineWidth = width
      sheet.beginPath()
      for (const shift of [-1, 0, 1]) { sheet.moveTo((shift - 0.5) * period, period * 1.5); sheet.lineTo((shift + 1.5) * period, -period * 0.5) }
      sheet.stroke()
    }
  })
}

export function halftone(g: Native, grid: Grid, color: Rgb, tone: number, turn = 0): CanvasPattern {
  const level = levelOf(tone)
  const period = HALFTONE_PITCH
  const radius = Math.sqrt((level + 0.7) / LEVELS / 2 / Math.PI) * period * 1.06
  return tile({ g, grid }, {
    name: `halftone${turn}`, period, turn, color, level,
    draw(sheet) {
      sheet.beginPath()
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]]) { sheet.moveTo(x * period, y * period); sheet.arc(x * period, y * period, radius, 0, Math.PI * 2) }
      sheet.fill()
    }
  })
}

export function bayer(g: Native, grid: Grid, color: Rgb, tone: number): CanvasPattern {
  const level = Math.round(tone * BAYER.length)
  return tile({ g, grid }, {
    name: 'bayer', period: BAYER_SIDE * BAYER_CELL, color, level,
    draw(sheet) {
      for (let row = 0; row < BAYER_SIDE; row++) for (let column = 0; column < BAYER_SIDE; column++) if (bayerAt(column, row) * BAYER.length < level) sheet.fillRect(column * BAYER_CELL, row * BAYER_CELL, BAYER_CELL, BAYER_CELL)
    }
  })
}
