export const COLUMNS = 90
export const ROWS = 60

export type Mask = (x: number, y: number) => boolean
export type Point = readonly [x: number, y: number]

export const anyOf = (...masks: Mask[]): Mask => (x, y) => masks.some((mask) => mask(x, y))
export const allOf = (...masks: Mask[]): Mask => (x, y) => masks.every((mask) => mask(x, y))

export function box(left: number, top: number, width: number, height: number, insets: readonly number[] = []): Mask {
  return (x, y) => {
    const column = x - left
    const row = y - top
    if (row < 0 || column < 0 || row >= height || column >= width) return false
    const inset = insets[Math.min(row, height - 1 - row)] ?? 0
    return column >= inset && column < width - inset
  }
}

export function disc(centerX: number, centerY: number, radius: number): Mask {
  return (x, y) => Math.hypot(x - centerX, y - centerY) < radius
}

const touches = (mask: Mask, x: number, y: number) => mask(x - 1, y) || mask(x + 1, y) || mask(x, y - 1) || mask(x, y + 1)
const surrounded = (mask: Mask, x: number, y: number) => mask(x - 1, y) && mask(x + 1, y) && mask(x, y - 1) && mask(x, y + 1)
export const around = (mask: Mask): Mask => (x, y) => !mask(x, y) && touches(mask, x, y)
export const edgeOf = (mask: Mask): Mask => (x, y) => mask(x, y) && !surrounded(mask, x, y)
export const checker: Mask = (x, y) => (x + y) % 2 === 0

const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
export const bayer = (x: number, y: number, level: number): boolean => level > (BAYER[y & 3][x & 3] + 0.5) / 16

export class DotGrid<Tone extends string> {
  private readonly cells = new Map<number, Tone>()

  dot(x: number, y: number, tone: Tone): this {
    if (x >= 0 && y >= 0 && x < COLUMNS && y < ROWS) this.cells.set(y * COLUMNS + x, tone)
    return this
  }

  fill(mask: Mask, tone: Tone | ((x: number, y: number) => Tone)): this {
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLUMNS; x++) {
      if (mask(x, y)) this.dot(x, y, typeof tone === 'function' ? tone(x, y) : tone)
    }
    return this
  }

  stamp(rows: readonly string[], left: number, top: number, tone: Tone): this {
    rows.forEach((row, y) => [...row].forEach((cell, x) => { if (cell === '#') this.dot(left + x, top + y, tone) }))
    return this
  }

  faded(): DotGrid<Tone> {
    const half = new DotGrid<Tone>()
    for (const [index, tone] of this.cells) {
      const x = index % COLUMNS
      const y = (index - x) / COLUMNS
      if (checker(x, y)) half.dot(x, y, tone)
    }
    return half
  }

  paths(): [Tone, string][] {
    const paths = new Map<Tone, string>()
    for (const [index, tone] of this.cells) {
      const x = index % COLUMNS
      paths.set(tone, `${paths.get(tone) ?? ''}M${x} ${(index - x) / COLUMNS}h1v1h-1z`)
    }
    return [...paths]
  }
}
