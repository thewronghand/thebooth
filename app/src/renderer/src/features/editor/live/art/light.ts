import { isPaper, type Colors, type Drawing, type Stage } from './stage'
import { chance, clamp, mix } from './track'

type Channels = [Float32Array, Float32Array, Float32Array]

const RAMP = 256
const GAMMA = 2.2
const MOST_PIXELS = 240_000
const SHRINK = 4
const TONES = 4096
const BRIGHTEST = 6
const GRAIN = 4096
const SURFACE_FAILED = '빛 그림판을 만들지 못했습니다.'

const channels = (size: number): Channels => [new Float32Array(size), new Float32Array(size), new Float32Array(size)]

const linear = (hue: string): number[] => [1, 3, 5].map((at) => (parseInt(hue.slice(at, at + 2), 16) / 255) ** GAMMA)

function rampOf(hues: readonly string[]): Float32Array {
  const stops = hues.map(linear)
  const ramp = new Float32Array(RAMP * 3)
  for (let index = 0; index < RAMP; index++) {
    const spot = index / (RAMP - 1) * (stops.length - 1)
    const stop = Math.min(stops.length - 2, Math.floor(spot))
    for (let channel = 0; channel < 3; channel++) ramp[index * 3 + channel] = mix(stops[stop][channel], stops[stop + 1][channel], spot - stop)
  }
  return ramp
}

const TONE = Float32Array.from({ length: TONES }, (_, index) => 255 * (1 - Math.exp(-((index / TONES) ** 2) * BRIGHTEST)) ** (1 / GAMMA))
const NOISE = Float32Array.from({ length: GRAIN }, (_, index) => (chance(index) - chance(index + GRAIN)) * 0.9)

interface Line { length: number; lines: number; radius: number; step: number; stride: number }

function blur(from: Float32Array, to: Float32Array, { length, lines, radius, step, stride }: Line): void {
  const share = 1 / (2 * radius + 1)
  for (let line = 0; line < lines; line++) {
    const start = line * stride
    let sum = 0
    for (let index = -radius; index <= radius; index++) sum += from[start + clamp(index, 0, length - 1) * step]
    for (let index = 0; index < length; index++) {
      to[start + index * step] = sum * share
      sum += from[start + Math.min(length - 1, index + radius + 1) * step] - from[start + Math.max(0, index - radius) * step]
    }
  }
}

export class Light {
  readonly light: Channels
  private readonly small: { width: number; height: number; glow: Channels; spare: Float32Array }
  private readonly image: ImageData
  private readonly canvas: OffscreenCanvas
  private readonly context: OffscreenCanvasRenderingContext2D
  private readonly ramp: Float32Array
  private readonly floor: readonly number[]
  readonly paper: boolean
  gain = 1
  private red = 0
  private green = 0
  private blue = 0

  constructor(readonly width: number, readonly height: number, colors: Colors, readable: boolean, private readonly craft?: (image: ImageData) => void) {
    this.light = channels(width * height)
    const [low, tall] = [Math.max(2, Math.floor(width / SHRINK)), Math.max(2, Math.floor(height / SHRINK))]
    this.small = { width: low, height: tall, glow: channels(low * tall), spare: new Float32Array(low * tall) }
    this.image = new ImageData(width, height)
    this.canvas = new OffscreenCanvas(width, height)
    const context = this.canvas.getContext('2d', { willReadFrequently: readable })
    if (!context) throw new Error(SURFACE_FAILED)
    this.context = context
    this.floor = linear(colors.ground)
    this.paper = isPaper(colors)
    const ramp = rampOf(colors.hues)
    this.ramp = this.paper ? ramp.map((value) => 1 - value) : ramp
  }

  clear(): void { for (const channel of this.light) channel.fill(0) }

  ink(place: number): void {
    const at = Math.floor(clamp(place) * (RAMP - 1)) * 3
    this.red = this.ramp[at]
    this.green = this.ramp[at + 1]
    this.blue = this.ramp[at + 2]
  }

  put(x: number, y: number, power: number): void {
    const { width, height, light: [red, green, blue] } = this
    if (!(x >= 0 && y >= 0 && x < width - 1 && y < height - 1)) return
    const [column, row] = [Math.floor(x), Math.floor(y)]
    const [right, down, at] = [x - column, y - row, row * width + column]
    const strength = power * this.gain
    this.spill(red, at, this.red * strength, right, down)
    this.spill(green, at, this.green * strength, right, down)
    this.spill(blue, at, this.blue * strength, right, down)
  }

  private spill(channel: Float32Array, at: number, power: number, right: number, down: number): void {
    const { width } = this
    channel[at] += (1 - right) * (1 - down) * power
    channel[at + 1] += right * (1 - down) * power
    channel[at + width] += (1 - right) * down * power
    channel[at + width + 1] += right * down * power
  }

  private bloom(source: Float32Array, glow: Float32Array): void {
    const { width, small: { width: low, height: tall, spare } } = this
    for (let row = 0; row < tall; row++) {
      for (let column = 0; column < low; column++) {
        let sum = 0
        for (let line = 0; line < SHRINK; line++) {
          const at = (row * SHRINK + line) * width + column * SHRINK
          sum += source[at] + source[at + 1] + source[at + 2] + source[at + 3]
        }
        glow[row * low + column] = sum / SHRINK ** 2
      }
    }
    const total = new Float32Array(low * tall)
    for (const radius of [Math.max(1, Math.floor(width / 260)), Math.max(2, Math.floor(width / 70))]) {
      for (let pass = 0; pass < 2; pass++) {
        blur(glow, spare, { length: low, lines: tall, radius, step: 1, stride: low })
        blur(spare, glow, { length: tall, lines: low, radius, step: low, stride: 1 })
      }
      for (let index = 0; index < total.length; index++) total[index] += glow[index]
    }
    glow.set(total)
  }

  develop(bloom: number, exposure: number): OffscreenCanvas {
    const { width, height, light, small: { width: low, height: tall, glow }, image: { data } } = this
    const blank = this.floor.map((value) => 255 * value ** (1 / GAMMA))
    if (bloom > 0) light.forEach((channel, index) => { this.bloom(channel, glow[index]) })
    let at = 0
    for (let y = 0; y < height; y++) {
      const down = clamp((y - 1.5) / SHRINK, 0, tall - 1.001)
      const row = Math.floor(down)
      const lower = down - row
      const edge = (y / height - 0.5) ** 2
      for (let x = 0; x < width; x++, at++) {
        const across = clamp((x - 1.5) / SHRINK, 0, low - 1.001)
        const column = Math.floor(across)
        const right = across - column
        const spot = row * low + column
        const shade = this.paper ? 1 : 1 - 1.1 * ((x / width - 0.5) ** 2 + edge)
        const grain = NOISE[(at * 7 + y * 131) & (GRAIN - 1)]
        for (let channel = 0; channel < 3; channel++) {
          const soft = glow[channel]
          const halo = bloom === 0 ? 0 : (soft[spot] * (1 - right) + soft[spot + 1] * right) * (1 - lower) + (soft[spot + low] * (1 - right) + soft[spot + low + 1] * right) * lower
          const power = (light[channel][at] + halo * bloom) * exposure
          data[at * 4 + channel] = this.paper
            ? blank[channel] * Math.exp(-power / GAMMA)
            : TONE[Math.min(TONES - 1, Math.floor(Math.sqrt((power + this.floor[channel]) * shade / BRIGHTEST) * TONES))] + grain
        }
        data[at * 4 + 3] = 255
      }
    }
    this.craft?.(this.image)
    this.context.putImageData(this.image, 0, 0)
    return this.canvas
  }
}

export function lit(bloom: number, exposure: number, paint: (light: Light, moment: number) => void): Drawing {
  const lights = new WeakMap<Stage, Light>()
  return (stage, moment) => {
    let light = lights.get(stage)
    if (!light) {
      const [width, height] = [stage.width * stage.glow, stage.height * stage.glow]
      const shrink = Math.min(1, Math.sqrt(MOST_PIXELS / (width * height)))
      light = new Light(Math.max(8, Math.round(width * shrink)), Math.max(8, Math.round(height * shrink)), stage.colors, stage.dotted, stage.develop)
      lights.set(stage, light)
    }
    light.clear()
    paint(light, moment)
    stage.g.imageSmoothingQuality = 'high'
    stage.g.drawImage(light.develop(stage.flat ? 0 : bloom, exposure), 0, 0, stage.width, stage.height)
    stage.step()
  }
}
