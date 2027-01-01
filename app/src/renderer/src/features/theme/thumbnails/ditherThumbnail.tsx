import { allOf, anyOf, around, bayer, DotGrid, type Mask, type Point } from '@/features/practice/calibration/dotGrid'
import { dots, type Thumbnail } from './dots'

type Tone = 'ground' | 'haze' | 'dark' | 'mid' | 'pale' | 'star'

const COLORS: Record<'light' | 'dark', Record<Tone, string>> = {
  light: { ground: '#f1edf8', haze: '#c3b1e3', dark: '#311f4a', mid: '#8a70bd', pale: '#ffffff', star: '#5a4480' },
  dark: { ground: '#1a171f', haze: '#4a3d63', dark: '#3b2c58', mid: '#9a7fd0', pale: '#f0e8fb', star: '#dccff2' }
}
const CELLS = 60
const CENTER = 29.5
const RADIUS = 16.5
const STARS: readonly Point[] = [[6, 8], [14, 4], [50, 6], [55, 20], [4, 26], [44, 11], [24, 6], [8, 50], [53, 49]]

const planet: Mask = (x, y) => Math.hypot(x - CENTER, y - CENTER) < RADIUS
const tilt = (x: number, y: number): Point => {
  const [dx, dy] = [x - CENTER, y - CENTER]
  return [dx * 0.94 - dy * 0.34, dx * 0.34 + dy * 0.94]
}
const reach = (x: number, y: number) => { const [u, v] = tilt(x, y); return Math.hypot(u, v * 3.6) }
const inFront = (x: number, y: number) => tilt(x, y)[1] > 0
const ring: Mask = (x, y) => reach(x, y) > 20.5 && reach(x, y) < 29 && (inFront(x, y) || !planet(x, y))
const gap: Mask = (x, y) => Math.abs(reach(x, y) - 20) < 1.6 && inFront(x, y) && planet(x, y)

function light(x: number, y: number): number {
  const [dx, dy] = [(x - CENTER) / RADIUS, (y - CENTER) / RADIUS]
  return -dx * 0.55 - dy * 0.55 + Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy)) * 0.63
}
const shade = (x: number, y: number): Tone => {
  const level = light(x, y)
  return level > 0.5 ? bayer(x, y, (level - 0.5) * 2.2) ? 'pale' : 'mid' : bayer(x, y, level * 1.9) ? 'mid' : 'dark'
}

const grid = new DotGrid<Tone>()
  .fill(allOf((x) => x < CELLS, (x, y) => bayer(x, y, (y - 26) / 44)), 'haze')
for (const star of STARS) grid.dot(...star, 'star')
grid
  .fill(around(anyOf(planet, ring)), 'dark')
  .fill(planet, shade)
  .fill(gap, 'dark')
  .fill(ring, (x, y) => bayer(x, y, (reach(x, y) - 19) / 11) ? 'pale' : 'mid')
  .fill((x, y) => ring(x, y) && (Math.abs(reach(x, y) - 20.9) < 0.7 || reach(x, y) > 28), 'dark')

export const ditherThumbnail: Thumbnail = (mode) => dots(CELLS, COLORS[mode], 'ground', grid)
