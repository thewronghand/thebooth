import type { Bench } from './craftCanvas'
import type { Rgb } from './ink'

const [RED, GREEN, BLUE] = [0.3, 0.59, 0.11]
const luma = (red: number, green: number, blue: number): number => red * RED + green * GREEN + blue * BLUE

export type Pixel = (tone: number, x: number, y: number) => void
export interface Plate { out: [red: number, green: number, blue: number]; sharp: number }

export function shadePicture({ inks: { ground, ink }, width, grid: { unit } }: Bench, { data, width: columns, height: rows }: ImageData, shade: (plate: Plate) => Pixel): void {
  const sharp = columns / (width / unit)
  const out: Plate['out'] = [0, 0, 0]
  const paint = shade({ out, sharp })
  const base = luma(...ground)
  const reach = luma(...ink) - base
  let at = 0
  for (let row = 0; row < rows; row++) {
    const y = (row + 0.5) / sharp
    for (let column = 0; column < columns; column++, at += 4) {
      const tone = (luma(data[at], data[at + 1], data[at + 2]) - base) / reach
      paint(tone < 0 ? 0 : tone > 1 ? 1 : tone, (column + 0.5) / sharp, y)
      data[at] = out[0]
      data[at + 1] = out[1]
      data[at + 2] = out[2]
    }
  }
}

export function mixInto(out: Plate['out'], from: Rgb, to: Rgb, amount: number): void {
  out[0] = from[0] + (to[0] - from[0]) * amount
  out[1] = from[1] + (to[1] - from[1]) * amount
  out[2] = from[2] + (to[2] - from[2]) * amount
}

export const covered = (inside: number, sharp: number): number => { const cover = inside * sharp + 0.5; return cover < 0 ? 0 : cover > 1 ? 1 : cover }
export const ramp = (value: number, from: number, to: number): number => { const place = (value - from) / (to - from); return place < 0 ? 0 : place > 1 ? 1 : place }

export function dotAway(x: number, y: number, pitch: number, [cos, sin]: readonly [cos: number, sin: number]): number {
  const u = (x * cos + y * sin) / pitch
  const v = (y * cos - x * sin) / pitch
  const [a, b] = [u - Math.round(u), v - Math.round(v)]
  return Math.sqrt(a * a + b * b) * pitch
}
