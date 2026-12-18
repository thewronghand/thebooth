export const TEST_TONE_SECONDS = 0.04
export const LONGEST_DELAY_SECONDS = 0.7
const FROM_HZ = 1000
const TO_HZ = 4000
const LAG_STEP = 2
const MIN_LIKENESS = 0.2
const AGREE_SECONDS = 0.005

export function testTone(sampleRate: number): Float32Array<ArrayBuffer> {
  const length = Math.round(TEST_TONE_SECONDS * sampleRate)
  return Float32Array.from({ length }, (_, index) => {
    const time = index / sampleRate
    const phase = 2 * Math.PI * (FROM_HZ * time + (TO_HZ - FROM_HZ) * time * time / (2 * TEST_TONE_SECONDS))
    return Math.sin(phase) * Math.sin(Math.PI * index / (length - 1)) ** 2
  })
}

function likeness(recording: Float32Array, tone: Float32Array, start: number): number {
  let product = 0
  let energy = 0
  for (let index = 0; index < tone.length; index += 1) {
    const value = recording[start + index] ?? 0
    product += value * tone[index]
    energy += value * value
  }
  return energy === 0 ? 0 : Math.abs(product) / Math.sqrt(energy)
}

function delayOf(recording: Float32Array, tone: Float32Array, start: number, sampleRate: number, longestSeconds: number): number | null {
  const norm = Math.sqrt(tone.reduce((sum, value) => sum + value * value, 0))
  const longest = Math.round(longestSeconds * sampleRate)
  let best = 0
  let found = 0
  const look = (lag: number) => {
    const value = likeness(recording, tone, start + lag)
    if (value > best) { best = value; found = lag }
  }
  for (let lag = 0; lag <= longest; lag += LAG_STEP) look(lag)
  const coarse = found
  for (let lag = Math.max(0, coarse - LAG_STEP + 1); lag < coarse + LAG_STEP; lag += 1) look(lag)
  return best / norm >= MIN_LIKENESS ? found / sampleRate : null
}

export function findRoundTrip(recording: Float32Array, starts: readonly number[], sampleRate: number, longestSeconds = LONGEST_DELAY_SECONDS): number | null {
  const tone = testTone(sampleRate)
  const delays = starts.map((start) => delayOf(recording, tone, start, sampleRate, longestSeconds)).filter((delay) => delay !== null).sort((a, b) => a - b)
  const middle = delays[Math.floor(delays.length / 2)]
  if (middle === undefined) return null
  const agreeing = delays.filter((delay) => Math.abs(delay - middle) <= AGREE_SECONDS)
  return agreeing.length * 2 > starts.length ? middle : null
}
