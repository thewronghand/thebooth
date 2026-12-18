export interface Leak { speaker: boolean; clean: boolean; audible: Uint8Array }

const SILENCE_DB = 20 * Math.log10(1e-5)
const SPEAKER_DROP_DB = 6
const CERTAIN_DROP_DB = 3
const VOICE_SPREAD_DB = 17
const AUDIBLE_DB = 13
const ACTIVE_RANGE_DB = 20
const SMOOTH_HOPS = 2

export function percentile(values: ArrayLike<number>, percent: number): number {
  const sorted = Float64Array.from(values).sort()
  const at = (sorted.length - 1) * percent / 100
  const low = Math.floor(at)
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low)
}

function levels(sampleAt: (index: number) => number, size: number, hop: number): Float64Array {
  const count = Math.floor(size / hop) + 1
  const power = new Float64Array(count)
  for (let index = 0; index < size; index += 1) power[Math.floor(index / hop)] += sampleAt(index) ** 2 / hop
  return power.map((_, at) => {
    let sum = 0
    for (let near = Math.max(0, at - SMOOTH_HOPS); near <= Math.min(count - 1, at + SMOOTH_HOPS); near += 1) sum += power[near]
    return 10 * Math.log10(sum / (2 * SMOOTH_HOPS + 1) + 1e-14)
  })
}

interface Levels { heard: Float64Array; played: Float64Array; left: Float64Array; active: number[] }

function levelsOf(mic: Float32Array, echo: Float32Array, rate: number): Levels {
  const hop = rate / 100
  const played = levels((index) => echo[index], echo.length, hop)
  const floor = Math.max(percentile(played, 95) - ACTIVE_RANGE_DB, SILENCE_DB)
  return {
    heard: levels((index) => mic[index], mic.length, hop),
    left: levels((index) => mic[index] - echo[index], mic.length, hop),
    played,
    active: Array.from(played.keys()).filter((index) => played[index] > floor)
  }
}

function removed({ heard, left, active }: Levels): number {
  return active.length === 0 ? 0 : -percentile(active.map((index) => left[index] - heard[index]), 5)
}

export function surelyHeadphones(mic: Float32Array, echo: Float32Array, rate: number): boolean {
  return removed(levelsOf(mic, echo, rate)) < CERTAIN_DROP_DB
}

export function leakOf(mic: Float32Array, echo: Float32Array, rate: number): Leak {
  const measured = levelsOf(mic, echo, rate)
  const { played, left, active } = measured
  if (removed(measured) < SPEAKER_DROP_DB) return { speaker: false, clean: true, audible: new Uint8Array(played.length).fill(1) }
  const over = left.map((level, index) => level - played[index])
  const heardOver = active.map((index) => over[index])
  return {
    speaker: true,
    clean: percentile(heardOver, 90) - percentile(heardOver, 10) >= VOICE_SPREAD_DB,
    audible: Uint8Array.from(over, (level) => level > -AUDIBLE_DB ? 1 : 0)
  }
}
