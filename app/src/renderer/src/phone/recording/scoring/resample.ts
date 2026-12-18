export const SCORING_RATE = 16000
const TAPS_PER_SIDE = 10
const KAISER_BETA = 5

interface Filter { taps: Float64Array; half: number }
const filters = new Map<string, Filter>()

function bessel(x: number): number {
  let sum = 1
  let term = 1
  for (let order = 1; term > sum * 1e-12; order += 1) {
    term *= (x / 2 / order) ** 2
    sum += term
  }
  return sum
}

function filterFor(up: number, down: number): Filter {
  const key = `${up}/${down}`
  const known = filters.get(key)
  if (known) return known
  const widest = Math.max(up, down)
  const half = TAPS_PER_SIDE * widest
  const taps = Float64Array.from({ length: 2 * half + 1 }, (_, index) => {
    const at = (index - half) / widest
    const window = bessel(KAISER_BETA * Math.sqrt(Math.max(0, 1 - ((index - half) / half) ** 2)))
    return (at === 0 ? 1 : Math.sin(Math.PI * at) / (Math.PI * at)) * window
  })
  const gain = up / taps.reduce((sum, value) => sum + value, 0)
  const made = { taps: taps.map((value) => value * gain), half }
  filters.set(key, made)
  return made
}

export const resampledLength = (length: number, up: number, down: number): number => Math.ceil(length * up / down)

export function resample(sound: Float32Array, up: number, down: number, first = 0, count = resampledLength(sound.length, up, down) - first): Float32Array<ArrayBuffer> {
  const { taps, half } = filterFor(up, down)
  const out = new Float32Array(count)
  for (let index = 0; index < count; index += 1) {
    const at = (first + index) * down + half
    let source = Math.floor(at / up)
    let tap = at - source * up
    if (source >= sound.length) { tap += (source - sound.length + 1) * up; source = sound.length - 1 }
    let value = 0
    for (; tap < taps.length && source >= 0; tap += up, source -= 1) value += taps[tap] * sound[source]
    out[index] = value
  }
  return out
}
