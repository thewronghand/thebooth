import { around, box, checker, DotGrid, edgeOf } from '@/features/practice/calibration/dotGrid'
import { dots, type Thumbnail } from './dots'

type Tone = 'ground' | 'grid' | 'screen' | 'line' | 'dim' | 'live' | 'shadow'

const COLORS: Record<'light' | 'dark', Record<Tone, string>> = {
  light: { ground: '#ffe3b8', grid: '#f2c98a', screen: '#fffaf1', line: '#402200', dim: '#d99500', live: '#2b8a3e', shadow: '#b37400' },
  dark: { ground: '#16120a', grid: '#33280f', screen: '#221b0c', line: '#ffb000', dim: '#8a5f00', live: '#8fce4a', shadow: '#4a3510' }
}
const WINDOW = box(5, 7, 38, 33)
const PROMPT = ['##.....', '.##....', '..##...', '...##..', '..##...', '.##....', '##.....']
const BARS = [4, 7, 11, 8, 13, 9, 5, 10, 6, 3]

const grid = new DotGrid<Tone>()
  .fill((x, y) => x < 48 && y < 48 && x % 4 === 1 && y % 4 === 1, 'grid')
  .fill(box(8, 10, 38, 33), 'shadow')
  .fill(WINDOW, 'screen')
  .fill(edgeOf(WINDOW), 'line')
  .fill(box(5, 7, 38, 6), 'line')
  .fill(box(8, 9, 2, 2), 'screen').fill(box(12, 9, 2, 2), 'screen').fill(box(16, 9, 2, 2), 'screen')
  .stamp(PROMPT, 9, 16, 'line')
  .fill(box(18, 16, 5, 7), 'live')
BARS.forEach((height, index) => grid.fill(box(9 + index * 3, 38 - height, 2, height), (x, y) => y < 40 - height ? 'line' : checker(x, y) ? 'line' : 'dim'))
grid.fill(around(box(5, 7, 38, 33)), 'ground')

export const terminalThumbnail: Thumbnail = (mode) => dots(48, COLORS[mode], 'ground', grid)
