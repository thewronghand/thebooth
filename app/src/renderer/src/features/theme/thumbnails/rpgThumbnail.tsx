import { allOf, anyOf, around, box, disc, DotGrid, type Mask, type Point } from '@/features/practice/calibration/dotGrid'
import { dots, type Thumbnail } from './dots'

type Tone = 'ground' | 'star' | 'line' | 'gold' | 'goldDark' | 'shield' | 'shieldDark' | 'blade' | 'bladeMid' | 'bladeDark' | 'grip'

const COLORS: Record<'light' | 'dark', Record<Tone, string>> = {
  light: { ground: '#b8c7f8', star: '#ffffff', line: '#161d4a', gold: '#ffd93b', goldDark: '#c98a1e', shield: '#4560d2', shieldDark: '#2438b6', blade: '#ffffff', bladeMid: '#d5dffc', bladeDark: '#8fa5ee', grip: '#a8473d' },
  dark: { ground: '#0d1338', star: '#8a9af0', line: '#060a22', gold: '#ffd93b', goldDark: '#c08a1c', shield: '#4f63d2', shieldDark: '#2f3f9c', blade: '#ffffff', bladeMid: '#dde4ff', bladeDark: '#8a9af0', grip: '#b8524a' }
}
const STARS: readonly Point[] = [[4, 6], [12, 3], [25, 2], [3, 20], [44, 24], [42, 36], [6, 30], [36, 44], [45, 43], [20, 45], [34, 3]]

const heater = (half: number, top: number, bottom: number): Mask => (x, y) => {
  if (y < top || y > bottom) return false
  const fall = Math.max(0, (y - top - (bottom - top) * 0.4) / ((bottom - top) * 0.6))
  return Math.abs(x - 24) <= half * Math.sqrt(1 - fall * fall)
}
const rim = heater(16, 8, 42.5)
const face = heater(13, 11, 39.5)
const along = (x: number, y: number) => x - y
const across = (x: number, y: number) => x + y - 47
const blade: Mask = (x, y) => along(x, y) >= -10 && along(x, y) + Math.abs(across(x, y)) <= 36 && Math.abs(across(x, y)) <= 3
const guard: Mask = (x, y) => along(x, y) >= -15 && along(x, y) < -10 && Math.abs(across(x, y)) <= 12
const grip: Mask = (x, y) => along(x, y) >= -28 && along(x, y) < -15 && Math.abs(across(x, y)) <= 2
const pommel = disc(7.5, 39.5, 3.2)
const sword = anyOf(blade, guard, grip, pommel)

const grid = new DotGrid<Tone>()
for (const star of STARS) grid.dot(...star, 'star')
grid
  .fill(around(rim), 'line')
  .fill(rim, (x) => x < 24 ? 'gold' : 'goldDark')
  .fill(around(face), 'line')
  .fill(face, (x) => x < 24 ? 'shield' : 'shieldDark')
  .fill(around(sword), 'line')
  .fill(grip, (x, y) => along(x, y) % 4 === 0 ? 'line' : 'grip')
  .fill(anyOf(guard, pommel), (x, y) => across(x, y) > 2 ? 'goldDark' : 'gold')
  .fill(blade, (x, y) => across(x, y) < 0 ? 'blade' : across(x, y) === 0 ? 'bladeMid' : 'bladeDark')
  .fill(allOf(anyOf(box(40, 8, 7, 1), box(43, 5, 1, 7)), (x, y) => !blade(x, y)), 'star')

export const rpgThumbnail: Thumbnail = (mode) => dots(48, COLORS[mode], 'ground', grid)
