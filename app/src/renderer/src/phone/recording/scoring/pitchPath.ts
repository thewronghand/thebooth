import { crossSpectrum, Fft } from './fft'
import { percentile } from './leak'
import { SCORING_RATE } from './resample'

const HOP = SCORING_RATE / 100
const WINDOW = Math.round(0.04 * SCORING_RATE)
const LONGEST = Math.ceil(SCORING_RATE / 65) + 1
const SHORTEST = Math.floor(SCORING_RATE / 1100)
const CUTOFF_HZ = 2000
const FILTER_TAPS = 47
const CANDIDATES = 8
const WIDTH = CANDIDATES + 1
const QUIET = { share: 0.05, least: 0.0005, most: 0.003 }
const WORST_DIP = 0.9
const LONG_LAG_COST = 0.02
const UNVOICED_COST = 0.8
const TOGGLE_COST = 0.12
const JUMP_COST = 0.04
const LARGEST_JUMP_COST = 0.5
const FREE_JUMP = 0.3

export const PITCH_PAD = WINDOW + LONGEST + FILTER_TAPS
export interface Candidates { semitones: Float32Array<ArrayBuffer>; costs: Float32Array<ArrayBuffer>; counts: Uint8Array<ArrayBuffer> }
export const pitchFrames = (samples: number): number => Math.floor(samples / HOP) + 1
export const frameStart = (frame: number): number => frame * HOP

const FILTER = (() => {
  const middle = (FILTER_TAPS - 1) / 2
  const taps = Float32Array.from({ length: FILTER_TAPS }, (_, index) => {
    const at = 2 * CUTOFF_HZ / SCORING_RATE * (index - middle)
    return (at === 0 ? 1 : Math.sin(Math.PI * at) / (Math.PI * at)) * (0.5 - 0.5 * Math.cos(2 * Math.PI * (index + 1) / (FILTER_TAPS + 1)))
  })
  const sum = taps.reduce((total, tap) => total + tap, 0)
  return taps.map((tap) => tap / sum)
})()

function lowPassed(sound: Float32Array): Float32Array {
  const middle = (FILTER_TAPS - 1) / 2
  const out = new Float32Array(sound.length)
  for (let index = middle; index < sound.length - middle; index += 1) {
    let sum = 0
    for (let tap = 0; tap < FILTER_TAPS; tap += 1) sum += FILTER[tap] * sound[index - middle + tap]
    out[index] = sum
  }
  return out
}

function lowest(dips: Float64Array): [hz: number, cost: number][] {
  const found: [number, number][] = []
  for (let lag = Math.max(2, SHORTEST); lag < LONGEST; lag += 1) {
    const [before, dip, after] = [dips[lag - 1], dips[lag], dips[lag + 1]]
    if (dip >= before || dip > after || dip >= WORST_DIP) continue
    const bend = before - 2 * dip + after
    const shift = bend > 0 ? (before - after) / (2 * bend) : 0
    const exact = lag + shift
    found.push([SCORING_RATE / exact, Math.max(0, dip - (before - after) * shift / 4) + LONG_LAG_COST * Math.log2(exact / SHORTEST)])
  }
  return found.sort((a, b) => a[1] - b[1]).slice(0, CANDIDATES)
}

export function quietLevel(sound: Float32Array): number {
  const levels = Array.from({ length: Math.ceil(sound.length / WINDOW) }, (_, index) => {
    const part = sound.subarray(index * WINDOW, (index + 1) * WINDOW)
    return Math.sqrt(part.reduce((sum, value) => sum + value * value, 0) / WINDOW)
  })
  return levels.length === 0 ? QUIET.most : Math.max(QUIET.least, Math.min(QUIET.most, percentile(levels, 95) * QUIET.share))
}

export function candidatesIn(padded: Float32Array, quiet: number): Candidates {
  const sound = lowPassed(padded)
  const frames = Math.floor((padded.length - 2 * PITCH_PAD) / HOP)
  const fft = new Fft(2 ** Math.ceil(Math.log2(WINDOW + 2 * LONGEST)))
  const found: Candidates = { semitones: new Float32Array(frames * WIDTH), costs: new Float32Array(frames * WIDTH), counts: new Uint8Array(frames).fill(1) }
  const re = new Float64Array(fft.size)
  const im = new Float64Array(fft.size)
  const dips = new Float64Array(LONGEST + 1)
  for (let frame = 0; frame < frames; frame += 1) {
    const begin = PITCH_PAD + frame * HOP - Math.round((WINDOW + LONGEST / 2) / 2)
    re.fill(0); im.fill(0)
    let energy = 0
    for (let index = 0; index < WINDOW + LONGEST; index += 1) {
      const value = sound[begin + index]
      im[index] = value
      if (index < WINDOW) { re[index] = value; energy += value * value }
    }
    if (Math.sqrt(energy / WINDOW) < quiet) continue
    found.costs[frame * WIDTH] = UNVOICED_COST
    fft.run(re, im)
    const [crossRe, crossIm] = crossSpectrum(re, im)
    fft.run(crossRe, crossIm, true)
    let shifted = energy
    let running = 0
    dips[0] = 1
    for (let lag = 1; lag <= LONGEST; lag += 1) {
      shifted += sound[begin + lag - 1 + WINDOW] ** 2 - sound[begin + lag - 1] ** 2
      const difference = Math.max(0, energy + shifted - 2 * crossRe[fft.size - lag])
      running += difference
      dips[lag] = running > 0 ? difference * lag / running : 1
    }
    const ranked = lowest(dips)
    ranked.forEach(([hz, cost], index) => {
      found.semitones[frame * WIDTH + index + 1] = 12 * Math.log2(hz)
      found.costs[frame * WIDTH + index + 1] = cost
    })
    found.counts[frame] = ranked.length + 1
  }
  return found
}

function moveCost(from: number, to: number, semitones: Float32Array, before: number, now: number): number {
  if (from === 0 || to === 0) return from === to ? 0 : TOGGLE_COST
  return Math.min(LARGEST_JUMP_COST, JUMP_COST * Math.max(0, Math.abs(semitones[now + to] - semitones[before + from]) - FREE_JUMP))
}

export function smoothPath({ semitones, costs, counts }: Candidates): Float32Array {
  const frames = counts.length
  const back = new Uint8Array(frames * WIDTH)
  let totals = Float64Array.from({ length: WIDTH }, (_, index) => costs[index])
  for (let frame = 1; frame < frames; frame += 1) {
    const now = frame * WIDTH
    const next = new Float64Array(WIDTH)
    for (let to = 0; to < counts[frame]; to += 1) {
      let best = Infinity
      for (let from = 0; from < counts[frame - 1]; from += 1) {
        const total = totals[from] + moveCost(from, to, semitones, now - WIDTH, now)
        if (total < best) { best = total; back[now + to] = from }
      }
      next[to] = best + costs[now + to]
    }
    totals = next
  }
  const hz = new Float32Array(frames)
  if (frames === 0) return hz
  let at = totals.subarray(0, counts[frames - 1]).reduce((best, total, index, all) => total < all[best] ? index : best, 0)
  for (let frame = frames - 1; frame >= 0; frame -= 1) {
    const index = frame * WIDTH + at
    hz[frame] = at === 0 ? 0 : 2 ** (semitones[index] / 12)
    at = back[index]
  }
  return hz
}

export function joined(parts: readonly Candidates[]): Candidates {
  const frames = parts.reduce((total, { counts }) => total + counts.length, 0)
  const all: Candidates = { semitones: new Float32Array(frames * WIDTH), costs: new Float32Array(frames * WIDTH), counts: new Uint8Array(frames) }
  let at = 0
  for (const { semitones, costs, counts } of parts) {
    all.semitones.set(semitones, at * WIDTH); all.costs.set(costs, at * WIDTH); all.counts.set(counts, at)
    at += counts.length
  }
  return all
}
