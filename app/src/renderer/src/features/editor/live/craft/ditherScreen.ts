import type { Colors } from '../art/stage'
import { hex } from './ink'
import { bayerAt } from './tiles'

const BARE = 0.04
const LINE_TONES = [0.2, 0.36, 0.62, 1] as const
const SPARSEST = 1 / 16
const LUMA = [0.3, 0.59, 0.11] as const

export const areaSpot = (column: number, row: number, tone: number): boolean => tone >= BARE && bayerAt(column, row) < Math.max(tone, SPARSEST)
export const lineTone = (tone: number): number => tone < BARE ? 0 : LINE_TONES.find((step) => tone <= step + 0.08) ?? 1

const luma = (red: number, green: number, blue: number): number => red * LUMA[0] + green * LUMA[1] + blue * LUMA[2]

const GAIN = 1.25
type Stop = readonly [red: number, green: number, blue: number]

export class DitherScreen {
  private readonly stops: readonly Stop[]
  private readonly tones: readonly number[]

  constructor({ ground, hues, ink }: Colors) {
    this.stops = [hex(ground), hex(hues[0]), hex(hues[1]), hex(hues[2]), hex(ink)]
    const base = luma(...this.stops[0])
    this.tones = this.stops.map((stop) => Math.abs(luma(...stop) - base))
  }

  snap(image: ImageData): void { this.redraw(image, () => 0.5) }

  apply(image: ImageData): void { this.redraw(image, bayerAt) }

  private redraw({ data, width }: ImageData, spot: typeof bayerAt): void {
    const gain = spot === bayerAt ? GAIN : 1
    const { stops, tones } = this
    const base = luma(...stops[0])
    for (let index = 0, at = 0; at < data.length; index++, at += 4) {
      const alpha = data[at + 3] / 255
      const tone = Math.abs(luma(data[at], data[at + 1], data[at + 2]) - base) * alpha * gain
      let level = 0
      while (level < tones.length - 2 && tone > tones[level + 1]) level += 1
      const column = index % width
      const upper = (tone - tones[level]) / (tones[level + 1] - tones[level]) > spot(column, (index - column) / width) ? level + 1 : level
      const color = stops[upper]
      data[at] = color[0]
      data[at + 1] = color[1]
      data[at + 2] = color[2]
      data[at + 3] = upper === 0 && alpha < 1 ? 0 : 255
    }
  }
}
