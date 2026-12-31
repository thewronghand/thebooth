import { repeatStarts } from '../noteGap'
import { bisectRight, type Word } from '../scene'

export type HitKind = number
export type Hit = readonly [at: number, kind: HitKind, strength: number]
export type Tone = readonly [start: number, end: number, midi: number]

export interface TrackData {
  long: number
  rate: number
  count: number
  bands: Uint8Array
  pan: Uint8Array
  waveRate: number
  left: Uint8Array
  right: Uint8Array
  hits: readonly Hit[]
  notes: readonly Tone[]
  beats: readonly number[]
  firstBar: number
  words: readonly Word[]
}

export interface LyricLine { words: readonly Word[]; start: number; end: number }

export const BEATS = 4
const FALL = 0.42
const TAIL = 7
const GLIDE = 0.09
const LINGER = 1.2
const LEAD = 0.3

export const clamp = (value: number, low = 0, high = 1): number => value < low ? low : value > high ? high : value
export const mix = (from: number, to: number, part: number): number => from + (to - from) * part
export const smooth = (part: number): number => { const x = clamp(part); return x * x * (3 - 2 * x) }
export function chance(seed: number): number { const value = Math.sin(seed * 127.1 + 11.7) * 43758.5453; return value - Math.floor(value) }
export function noise(x: number, seed = 0): number {
  const spot = Math.floor(x)
  return mix(chance(spot + seed * 57), chance(spot + 1 + seed * 57), smooth(x - spot)) * 2 - 1
}
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
export const pitchClass = (midi: number): number => ((Math.round(midi) % 12) + 12) % 12
export const className = (index: number): string => NAMES[pitchClass(index)]
export const noteName = (midi: number): string => `${className(midi)}${Math.floor(Math.round(midi) / 12) - 1}`

function linesOf(words: readonly Word[]): LyricLine[] {
  const groups = new Map<number, Word[]>()
  for (const word of words) groups.set(word[3], [...(groups.get(word[3]) ?? []), word])
  return [...groups.values()].map((group) => ({ words: group, start: group[0][0], end: group[group.length - 1][1] })).sort((a, b) => a.start - b.start)
}

export class Track {
  readonly low: number
  readonly high: number
  readonly bars: number
  private readonly starts: readonly number[]
  private readonly hitTimes: readonly number[]
  private readonly loudness: Float32Array
  private readonly longest: number
  private readonly repeats: ReadonlyMap<Tone, number>
  readonly lines: readonly LyricLine[]
  private readonly lineStarts: readonly number[]

  constructor(readonly data: TrackData) {
    this.starts = data.notes.map(([start]) => start)
    this.hitTimes = data.hits.map(([at]) => at)
    this.longest = data.notes.reduce((most, [start, end]) => Math.max(most, end - start), 0)
    this.repeats = repeatStarts(data.notes)
    this.lines = linesOf(data.words)
    this.lineStarts = this.lines.map(({ start }) => start)
    const pitches = data.notes.map(([, , midi]) => midi)
    this.low = pitches.reduce((low, midi) => Math.min(low, midi), 127) - 2
    this.high = pitches.reduce((high, midi) => Math.max(high, midi), 0) + 2
    this.loudness = Float32Array.from({ length: Math.floor(data.bands.length / data.count) }, (_, index) => {
      let sum = 0
      for (let band = 0; band < data.count; band++) sum += data.bands[index * data.count + band]
      return sum / data.count / 255
    })
    this.bars = Math.max(1, Math.ceil(this.bar(data.long)))
  }

  private raw(frame: number, band: number): number {
    return frame < 0 ? 0 : (this.data.bands[frame * this.data.count + band] ?? 0) / 255
  }

  level(moment: number, place: number): number {
    const spot = clamp(place) * (this.data.count - 1)
    const band = Math.min(Math.floor(spot), this.data.count - 2)
    const part = smooth(spot - band)
    const frame = Math.floor(moment * this.data.rate)
    let [sum, weight] = [0, 0]
    for (let back = 0; back < TAIL; back++) {
      const share = Math.exp(-back * FALL)
      sum += share * mix(this.raw(frame - back, band), this.raw(frame - back, band + 1), part)
      weight += share
    }
    return (sum / weight) ** 1.5
  }

  spectrum(moment: number, steps: number): Float32Array {
    const values = Float32Array.from({ length: steps + 1 }, (_, index) => this.level(moment, index / steps))
    for (let index = 1; index < steps; index++) values[index] = (values[index - 1] + 2 * values[index] + values[index + 1]) / 4
    return values
  }

  pan(moment: number, place: number): number {
    const frame = clamp(Math.floor(moment * this.data.rate), 0, this.loudness.length - 1)
    const band = Math.round(clamp(place) * (this.data.count - 1))
    let sum = 0
    for (let back = 0; back < TAIL; back++) sum += this.data.pan[Math.max(0, frame - back) * this.data.count + band] ?? 127
    return clamp((sum / TAIL / 255 - 0.5) * 2.2, -1, 1)
  }

  loud(moment: number): number {
    const frame = Math.round(moment * this.data.rate)
    let sum = 0
    for (let back = 0; back < TAIL; back++) sum += this.loudness[clamp(frame - back, 0, this.loudness.length - 1)] ?? 0
    return sum / TAIL
  }

  wave(moment: number, side: 'left' | 'right'): number {
    const value = this.data[side][Math.floor(moment * this.data.waveRate)]
    return value === undefined ? 0 : value / 127.5 - 1
  }

  beat(moment: number): number {
    const at = this.data.beats
    if (at.length < 2) return moment * 2
    const index = Math.min(at.length - 2, Math.max(0, bisectRight(at, moment) - 1))
    return index + (moment - at[index]) / (at[index + 1] - at[index]) + (BEATS - this.data.firstBar) % BEATS
  }

  bar(moment: number): number { return this.beat(moment) / BEATS }

  timeOfBar(bar: number): number {
    const at = this.data.beats
    const index = bar * BEATS - (BEATS - this.data.firstBar) % BEATS
    if (at.length < 2) return index / 2
    const spot = clamp(Math.floor(index), 0, at.length - 2)
    return at[spot] + (index - spot) * (at[spot + 1] - at[spot])
  }

  get bpm(): number {
    const at = this.data.beats
    return at.length < 2 ? 120 : Math.round(60 * (at.length - 1) / (at[at.length - 1] - at[0]))
  }

  latest(moment: number): number { return bisectRight(this.starts, moment) - 1 }

  within(from: number, to: number): readonly Tone[] {
    return this.data.notes.slice(Math.max(0, bisectRight(this.starts, from - this.longest) - 1), bisectRight(this.starts, to)).filter(([, end]) => end > from)
  }

  repeat(tone: Tone): number { return this.repeats.get(tone) ?? Infinity }

  sounding(moment: number): readonly Tone[] { return this.within(moment, moment) }

  hits(from: number, to: number): readonly Hit[] {
    return this.data.hits.slice(bisectRight(this.hitTimes, from), bisectRight(this.hitTimes, to))
  }

  strike(moment: number, kind: HitKind, fall = 6): number {
    let value = 0
    for (const [at, found, strength] of this.hits(moment - 1.2, moment)) if (found === kind) value = Math.max(value, strength * Math.exp(-(moment - at) * fall))
    return value
  }

  height(midi: number): number { return clamp((midi - this.low) / Math.max(1, this.high - this.low)) }

  top(moment: number): number {
    let [sum, weight] = [0, 0]
    for (let step = 0; step < 8; step++) {
      const at = moment - step * GLIDE / 3
      const tones = this.sounding(at)
      const last = this.data.notes[Math.max(0, this.latest(at))]
      const midi = tones.length > 0 ? Math.max(...tones.map((tone) => tone[2])) : last?.[2] ?? 60
      const share = Math.exp(-step * 0.5)
      sum += midi * share
      weight += share
    }
    return sum / weight
  }

  singing(moment: number): number {
    let value = 0
    for (const [start, end] of this.within(moment - 1.2, moment)) value = Math.max(value, moment < end ? smooth((moment - start) / 0.05) : Math.exp(-(moment - end) * 5))
    return value
  }

  line(moment: number): readonly Word[] {
    const next = bisectRight(this.lineStarts, moment)
    const [current, coming] = [this.lines[next - 1], this.lines[next]]
    if (!current) return coming?.words ?? []
    const rest = moment - current.end
    const ready = coming && rest > 0 && (rest > LINGER || coming.start - moment < LEAD)
    return ready ? coming.words : current.words
  }
}
