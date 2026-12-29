import { mix } from './track'

type Shade = readonly number[]

const LEVELS = 256
const [RED, GREEN, BLUE] = [77, 150, 29]
const OPACITY = 0xff << 24
const brightness = ([red, green, blue]: Shade): number => (red * RED + green * GREEN + blue * BLUE) / LEVELS

const vividness = (shade: Shade): number => Math.max(...shade) - Math.min(...shade)

export function ramp([ground, ...stops]: readonly Shade[]): Shade[] {
  const away = (shade: Shade) => Math.abs(brightness(shade) - brightness(ground))
  return stops.reduce<Shade[]>((shades, stop) => {
    const last = shades[shades.length - 1]
    if (away(stop) <= away(last)) return shades
    const between = last.map((value, channel) => Math.round(mix(value, stop[channel], 0.5)))
    const muddy = vividness(between) < Math.min(vividness(last), vividness(stop))
    return [...shades, ...(muddy ? [] : [between]), stop]
  }, [ground])
}

const packed = ([red, green, blue]: Shade): number => (blue << 16) | (green << 8) | red

export class DotSteps {
  private readonly colors: Int32Array

  constructor(stops: readonly Shade[]) {
    const shades = ramp(stops)
    const values = shades.map(brightness)
    this.colors = Int32Array.from({ length: LEVELS }, (_, level) =>
      packed(shades[values.reduce((best, value, index) => Math.abs(value - level) < Math.abs(values[best] - level) ? index : best, 0)]))
  }

  apply({ data }: ImageData): void {
    const { colors } = this
    const dots = new Int32Array(data.buffer, data.byteOffset, data.length / 4)
    for (let index = 0; index < dots.length; index++) {
      const dot = dots[index]
      const level = ((dot & 255) * RED + ((dot >> 8) & 255) * GREEN + ((dot >> 16) & 255) * BLUE) >> 8
      dots[index] = (dot & OPACITY) | colors[level]
    }
  }
}
