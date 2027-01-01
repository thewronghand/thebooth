import type { Native } from './craftCanvas'

const SURFACE_FAILED = '무늬를 만들지 못했습니다.'
const MOST_SETS = 256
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

const sets = new Map<string, readonly CanvasPattern[]>()

interface Tile { period: number; draw: (g: Native) => void }
interface Tiles { name: string; turn?: number; color: Rgb; count: number; at: (level: number) => Tile }
interface Bed { g: Native; grid: Grid }

function tile({ g, grid: { unit, device, origin: [x, y] } }: Bed, { period, draw }: Tile, shade: string, turn: number): CanvasPattern {
  const size = Math.max(1, Math.round(period * device))
  const image = new OffscreenCanvas(size, size)
  const sheet = image.getContext('2d')
  if (!sheet) throw new Error(SURFACE_FAILED)
  sheet.scale(size / period, size / period)
  sheet.fillStyle = shade
  sheet.strokeStyle = shade
  draw(sheet)
  const pattern = g.createPattern(image, 'repeat')
  if (!pattern) throw new Error(SURFACE_FAILED)
  const scale = period / size * unit
  pattern.setTransform(new DOMMatrix().translateSelf(x, y).rotateSelf(turn).scaleSelf(scale, scale))
  return pattern
}

function tilesOf(bed: Bed, { name, turn = 0, color, count, at }: Tiles): readonly CanvasPattern[] {
  const { unit, device, origin: [x, y] } = bed.grid
  const shade = `rgb(${color.map((value) => Math.min(255, Math.round(value / COLOR_STEP) * COLOR_STEP)).join(',')})`
  const key = [name, turn, shade, unit, device, x, y].join('|')
  const made = sets.get(key) ?? Array.from({ length: count }, (_, level) => tile(bed, at(level), shade, turn))
  sets.delete(key)
  const oldest = sets.size >= MOST_SETS ? sets.keys().next().value : undefined
  if (oldest !== undefined) sets.delete(oldest)
  sets.set(key, made)
  return made
}

const levelOf = (tone: number): number => Math.min(LEVELS - 1, Math.max(0, Math.floor(tone * LEVELS)))

export function hatch(g: Native, grid: Grid, color: Rgb, tone: number): CanvasPattern {
  return tilesOf({ g, grid }, {
    name: 'hatch', color, count: LEVELS,
    at: (level) => {
      const [period, width] = HATCHES[level]
      return { period, draw(sheet) {
        sheet.lineWidth = width
        sheet.beginPath()
        for (const shift of [-1, 0, 1]) { sheet.moveTo((shift - 0.5) * period, period * 1.5); sheet.lineTo((shift + 1.5) * period, -period * 0.5) }
        sheet.stroke()
      } }
    }
  })[levelOf(tone)]
}

export function halftone(g: Native, grid: Grid, color: Rgb, tone: number, turn = 0): CanvasPattern {
  const period = HALFTONE_PITCH
  return tilesOf({ g, grid }, {
    name: 'halftone', turn, color, count: LEVELS,
    at: (level) => ({ period, draw(sheet) {
      const radius = Math.sqrt((level + 0.7) / LEVELS / 2 / Math.PI) * period * 1.06
      sheet.beginPath()
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]]) { sheet.moveTo(x * period, y * period); sheet.arc(x * period, y * period, radius, 0, Math.PI * 2) }
      sheet.fill()
    } })
  })[levelOf(tone)]
}

export function bayer(g: Native, grid: Grid, color: Rgb, tone: number): CanvasPattern {
  return tilesOf({ g, grid }, {
    name: 'bayer', color, count: BAYER.length + 1,
    at: (level) => ({ period: BAYER_SIDE * BAYER_CELL, draw(sheet) {
      for (let row = 0; row < BAYER_SIDE; row++) for (let column = 0; column < BAYER_SIDE; column++) if (bayerAt(column, row) * BAYER.length < level) sheet.fillRect(column * BAYER_CELL, row * BAYER_CELL, BAYER_CELL, BAYER_CELL)
    } })
  })[Math.min(BAYER.length, Math.round(tone * BAYER.length))]
}
