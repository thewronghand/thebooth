import type { Mode } from '@/features/theme/theme'
import { allOf, anyOf, box, type DotGrid, type Mask, type Point } from './dotGrid'

export interface BudPlace { x: number; y: number; up: boolean }

export interface DotArt<Tone extends string> {
  colors: Record<Mode, Record<Tone, string>>
  paper: Tone
  arrow: Tone
  wave: { quiet: Tone; loud: Tone }
  backdrop: (phone: boolean) => DotGrid<Tone>
  mic: (live: boolean) => DotGrid<Tone>
  phone: () => DotGrid<Tone>
  bud: (place: BudPlace) => DotGrid<Tone>
  badge: () => DotGrid<Tone>
}

export const MIC_X = 60
export const MIC_TOP = 7
const head = box(MIC_X - 8, MIC_TOP, 17, 34, [6, 4, 3, 2, 1, 1])
const cradle = allOf(
  box(MIC_X - 12, MIC_TOP + 9, 25, 32, [9, 6, 4, 3, 2, 1, 1]),
  (x, y) => y >= MIC_TOP + 21 && !box(MIC_X - 10, MIC_TOP + 7, 21, 32, [8, 5, 3, 2, 1, 1])(x, y)
)
const pole = box(MIC_X - 1, MIC_TOP + 41, 3, 5)
const base = anyOf(box(MIC_X - 7, MIC_TOP + 45, 15, 1), box(MIC_X - 11, MIC_TOP + 46, 23, 3, [1]))
export const MIC = { head, pole, stand: anyOf(cradle, pole, base), all: anyOf(head, cradle, pole, base), lamp: box(MIC_X - 2, MIC_TOP + 23, 5, 5, [1]) }

export const PHONE = {
  shell: box(29, -20, 33, 51, [6, 4, 3, 2, 1, 1]),
  screen: box(31, -20, 29, 47, [4, 3, 2, 1]),
  bar: box(40, 24, 11, 1),
  port: box(35, 29, 5, 1),
  mic: box(49, 28, 5, 3, [1]),
  hole: [51, 29] as Point
}

export function budShapes({ x: centerX, y: centerY, up }: BudPlace) {
  const place = (mask: Mask): Mask => (x, y) => up ? mask(centerY - y, x - centerX) : mask(x - centerX, y - centerY)
  const body = place(anyOf(box(-6, -6, 13, 13, [4, 2, 1, 1]), box(-6, 0, 7, 23, [2, 1])))
  const tip = place(anyOf(box(7, -4, 5, 8, [1]), box(5, -3, 3, 6)))
  return { body, tip, all: anyOf(body, tip), slit: place(box(-4, 10, 2, 8)), sensor: place(box(-1, -3, 3, 3)), sensorCross: place(box(-1, -3, 3, 3, [1])), sensorCenter: place(box(0, -2, 1, 1)) }
}

export const BADGE_X = 45
export const BADGE_Y = 28
export const CHECK = ['..........##', '.........###', '........###.', '##.....###..', '###...###...', '.###.###....', '..#####.....', '...###......', '....#.......']
export const ARROW: readonly Point[] = [[22, 12], [23, 10], [25, 8], [27, 7], [29, 7], [31, 7], [33, 8], [32, 10], [33, 10], [34, 10], [35, 10], [36, 10], [33, 11], [34, 11], [35, 11], [34, 12]]
export const WAVES = [[1, 1, 0], [4, 4, 4, 3, 3, 2], [7, 7, 7, 7, 6, 6, 5, 4]] as const
