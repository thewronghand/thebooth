import { mix } from './track'

type Shade = readonly number[]

const LEVELS = 256
const brightness = ([red, green, blue]: Shade): number => 0.299 * red + 0.587 * green + 0.114 * blue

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

export class DotSteps {
  private readonly shades: readonly Shade[]
  private readonly nearest: Uint8Array

  constructor(stops: readonly Shade[]) {
    this.shades = ramp(stops)
    const values = this.shades.map(brightness)
    this.nearest = Uint8Array.from({ length: LEVELS }, (_, level) =>
      values.reduce((best, value, index) => Math.abs(value - level) < Math.abs(values[best] - level) ? index : best, 0))
  }

  apply({ data }: ImageData): void {
    for (let at = 0; at < data.length; at += 4) {
      const shade = this.shades[this.nearest[Math.round(brightness([data[at], data[at + 1], data[at + 2]]))]]
      data[at] = shade[0]
      data[at + 1] = shade[1]
      data[at + 2] = shade[2]
    }
  }
}
