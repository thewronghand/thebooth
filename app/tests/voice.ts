export const hzOf = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

export function randomSource(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

export function gaussian(random: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
}

export function voice(hz: number, seconds: number, sampleRate: number, level = 0.1): Float32Array {
  const harmonics = [0.5, 1, 0.7, 0.45, 0.3, 0.2, 0.12, 0.08].map((gain, index) => ({ gain, order: index + 1 })).filter(({ order }) => hz * order < sampleRate / 2)
  return Float32Array.from({ length: Math.round(seconds * sampleRate) }, (_, index) => level * harmonics.reduce((sum, { gain, order }) => sum + gain * Math.sin(2 * Math.PI * hz * order * index / sampleRate + order), 0))
}

export function withNoise(samples: Float32Array, decibels: number, random: () => number): Float32Array {
  const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
  const level = rms * 10 ** (-decibels / 20)
  return samples.map((value) => value + level * gaussian(random))
}
