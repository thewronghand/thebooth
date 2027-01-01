import type { Colors } from '../art/stage'
import { blend, css, hex, type Rgb } from './ink'
import { bayerAt } from './tiles'

const BARE = 0.04
const LINE_TONES = [0.2, 0.36, 0.62, 1] as const
const SPARSEST = 1 / 16
const PICKED_STEPS = [0, 0.3, 0.55, 0.8, 1] as const
const LUMA = [0.3, 0.59, 0.11] as const
const INKED = 0.42 * 255
const REACH = 3
const THRONG = 0.5
const SETTLED = 0.06
const WIDE = 9
const PACKED = 0.13 * (WIDE * 2 + 1) ** 2
const CROWDED = 0.62 * (REACH * 2 + 1) ** 2

export const areaSpot = (column: number, row: number, tone: number): boolean => tone >= BARE && bayerAt(column, row) < Math.max(tone, SPARSEST)
export const lineTone = (tone: number): number => tone < BARE ? 0 : LINE_TONES.find((step) => tone <= step + 0.08) ?? 1

const luma = (red: number, green: number, blue: number): number => red * LUMA[0] + green * LUMA[1] + blue * LUMA[2]

function crowds(lines: Uint8ClampedArray, width: number, height: number, reach = REACH): Uint16Array {
  const across = new Uint16Array(width * height)
  const all = new Uint16Array(width * height)
  const inked = (row: number, column: number) => column >= 0 && column < width && lines[(row * width + column) * 4 + 3] >= INKED ? 1 : 0
  for (let row = 0; row < height; row++) {
    let sum = 0
    for (let column = -reach; column < width; column++) {
      sum += inked(row, column + reach) - inked(row, column - reach - 1)
      if (column >= 0) across[row * width + column] = sum
    }
  }
  for (let column = 0; column < width; column++) {
    let sum = 0
    for (let row = -reach; row < height; row++) {
      if (row + reach < height) sum += across[(row + reach) * width + column]
      if (row - reach - 1 >= 0) sum -= across[(row - reach - 1) * width + column]
      if (row >= 0) all[row * width + column] = sum
    }
  }
  return all
}

function heading(from: Rgb, to: Rgb): Rgb {
  const [red, green, blue] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
  const long = Math.hypot(red, green, blue) || 1
  return [red / long, green / long, blue / long]
}

export interface Marks { faint: Uint8ClampedArray | null; firm: Uint8ClampedArray | null }

export class DitherScreen {
  private readonly stops: readonly Rgb[]
  private readonly tones: readonly number[]
  private readonly base: number
  private readonly side: 1 | -1
  private readonly strike: Rgb | null
  private readonly apart: Rgb
  readonly ground: string

  constructor({ ground, hues, ink }: Colors) {
    const [bare, full] = [hex(ground), hex(ink)]
    this.strike = hues.every((hue) => hue === hues[0]) ? hex(hues[0]) : null
    this.stops = this.strike ? PICKED_STEPS.map((step) => blend(bare, full, step)) : [bare, hex(hues[0]), hex(hues[1]), hex(hues[2]), full]
    const [struck, inked] = [heading(bare, this.strike ?? full), heading(bare, full)]
    this.apart = [struck[0] - inked[0], struck[1] - inked[1], struck[2] - inked[2]]
    this.ground = css(this.stops[0])
    this.base = luma(...this.stops[0])
    this.side = luma(...hex(ink)) < this.base ? -1 : 1
    this.tones = this.stops.map((stop) => this.tone(...stop))
  }

  private tone(red: number, green: number, blue: number): number { return Math.max(0, (luma(red, green, blue) - this.base) * this.side) }

  private struck(red: number, green: number, blue: number): Rgb | null {
    const { strike, apart, stops: [bare] } = this
    return strike && (red - bare[0]) * apart[0] + (green - bare[1]) * apart[1] + (blue - bare[2]) * apart[2] > 0 ? strike : null
  }

  private nearest(tone: number): number {
    const { tones } = this
    let level = 0
    while (level < tones.length - 1 && tone * 2 > tones[level] + tones[level + 1]) level += 1
    return level
  }

  solid(rgb: Rgb, alpha: number): string {
    const tone = this.tone(...rgb)
    return css(tone < 1 ? this.stops[0] : this.struck(...rgb) ?? this.stops[Math.max(1, this.nearest(tone * alpha))])
  }

  print({ data, width, height }: ImageData, { faint, firm }: Marks, gain: number): void {
    const { stops, tones } = this
    const crowd = faint && crowds(faint, width, height)
    const packed = faint && crowds(faint, width, height, WIDE)
    for (let index = 0, at = 0; at < data.length; index++, at += 4) {
      const alpha = data[at + 3] / 255
      const lines = firm !== null && firm[at + 3] >= INKED ? firm : faint !== null && faint[at + 3] >= INKED ? faint : null
      const line = lines === null ? 0 : this.tone(lines[at], lines[at + 1], lines[at + 2])
      const crowded = lines === faint && crowd !== null && crowd[index] > CROWDED
      const tone = Math.max(this.tone(data[at], data[at + 1], data[at + 2]) * alpha * gain, crowded ? line * THRONG : 0)
      let level = 0
      while (level < tones.length - 2 && tone > tones[level + 1]) level += 1
      const column = index % width
      if (((tone - tones[level]) / (tones[level + 1] - tones[level]) - SETTLED) / (1 - SETTLED * 2) > bayerAt(column, (index - column) / width)) level += 1
      const inked = lines !== null && !crowded
      const bright = lines === faint && packed !== null && packed[index] > PACKED ? stops.length - 2 : stops.length - 1
      if (inked) level = line < 1 ? 0 : Math.max(Math.min(this.nearest(line), bright), level)
      const from = inked && lines ? lines : data
      const color = level === 0 ? stops[0] : this.struck(from[at], from[at + 1], from[at + 2]) ?? stops[level]
      data[at] = color[0]
      data[at + 1] = color[1]
      data[at + 2] = color[2]
      data[at + 3] = level === 0 && alpha < 1 && !inked ? 0 : 255
    }
  }
}
