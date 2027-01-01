import { anyOf, around, box, disc, DotGrid, edgeOf, type Mask, type Point } from '@/features/practice/calibration/dotGrid'
import { dots, type Thumbnail } from './dots'

type Tone = 'sea' | 'wave' | 'foam' | 'sand' | 'field' | 'forest' | 'rock' | 'rockDark' | 'line' | 'gold' | 'red'

const COLORS: Record<'light' | 'dark', Record<Tone, string>> = {
  light: { sea: '#4560d2', wave: '#8fa5ee', foam: '#ffffff', sand: '#fff6cf', field: '#5ec46a', forest: '#3a9a50', rock: '#b0653a', rockDark: '#7c3f24', line: '#161d4a', gold: '#ffd93b', red: '#e0525a' },
  dark: { sea: '#4f63d2', wave: '#8a9af0', foam: '#ffffff', sand: '#fff2be', field: '#2c7a4c', forest: '#1d5a3a', rock: '#a85c34', rockDark: '#6e3820', line: '#060a22', gold: '#ffd93b', red: '#e0525a' }
}
const CELLS = 48
const TREE = ['..#..', '.###.', '#####', '.###.', '#####']
const PEAK = ['...#...', '..###..', '.#####.', '#######']
const CROSS = ['#...#', '.#.#.', '..#..', '.#.#.', '#...#']
const FLAG = ['##.', '###', '#..', '#..']
const TREES: readonly Point[] = [[7, 13], [12, 18], [7, 20], [36, 30], [33, 36]]
const PEAKS: readonly Point[] = [[13, 9], [19, 8], [22, 12]]
const TRAIL: readonly Point[] = [[20, 20], [22, 21], [24, 23], [25, 25], [26, 27], [26, 29], [25, 31], [25, 33]]

const north: Mask = (x, y) => Math.hypot((x - 18) / 15, (y - 17) / 11.5) < 1 + Math.sin(x * 0.9 + y) * 0.07
const south: Mask = (x, y) => Math.hypot((x - 31) / 12.5, (y - 32) / 11) < 1 + Math.sin(x + y * 0.8) * 0.07
const land = anyOf(north, south, disc(8, 38, 4.5), disc(41, 9, 3.6))
const inland: Mask = (x, y) => land(x, y) && land(x - 2, y) && land(x + 2, y) && land(x, y - 2) && land(x, y + 2)
const frame = (inset: number) => edgeOf(box(inset, inset, CELLS - inset * 2, CELLS - inset * 2))

const grid = new DotGrid<Tone>()
  .fill(box(0, 0, CELLS, CELLS), (x, y) => (x + Math.floor(y / 4) * 5) % 12 < 3 && y % 4 === 1 ? 'wave' : 'sea')
  .fill(around(land), 'foam')
  .fill(land, 'sand')
  .fill(inland, (x, y) => (x * 5 + y * 3) % 11 === 0 ? 'forest' : 'field')
for (const [x, y] of TREES) grid.stamp(TREE, x, y, 'forest').dot(x + 2, y + 5, 'rockDark')
for (const [x, y] of PEAKS) grid.stamp(PEAK, x, y, 'rockDark').dot(x + 3, y, 'foam').stamp(['.##', '###'], x + 1, y + 2, 'rock')
for (const step of TRAIL) grid.dot(...step, 'line')
grid
  .fill(anyOf(box(28, 17, 9, 8), box(27, 14, 3, 11), box(35, 14, 3, 11)), 'line')
  .fill(anyOf(box(29, 19, 7, 5), box(28, 15, 1, 9), box(36, 15, 1, 9)), 'foam')
  .fill(box(31, 21, 3, 3), 'rockDark')
  .fill(anyOf(box(28, 15, 1, 2), box(36, 15, 1, 2)), 'red')
  .stamp(FLAG, 32, 13, 'red')
  .stamp(CROSS, 23, 36, 'line')
  .stamp(CROSS, 23, 35, 'red')
  .fill(anyOf(frame(0), frame(2)), 'line')
  .fill(frame(1), 'gold')

export const rpgThumbnail: Thumbnail = (mode) => dots(CELLS, COLORS[mode], 'sea', grid)
