import type { AnyLayout, SoundSource } from '@/lib/api'
import { isUpright } from '../uprightLayout'
import type { Tone } from './palette'
import type { Sound } from './sound'

export type Box = readonly [left: number, top: number, right: number, bottom: number]
export type Span = readonly [start: number, end: number]
export interface Note { start: number; end: number; midi: number }
export type ShadeChange = readonly [at: number, tone: Tone]
export type Word = readonly [start: number, end: number, text: string, line: number]
export interface Scene { notes: readonly Note[]; levels: readonly number[]; levelRate: number; sound?: Sound; source?: SoundSource; alone?: Partial<Record<'vocals' | 'mr', Sound>>; words?: readonly Word[] }
export interface Held { start: number; end: number; midi: number; order: number }

export const stageSize = (layout?: AnyLayout): readonly [width: number, height: number] => isUpright(layout) ? [720, 1560] : [1280, 720]
export const FPS = 30
export const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const
const INTERVALS = ['', 'm2', 'M2', 'm3', 'M3', 'P4', 'TT', 'P5', 'm6', 'M6', 'm7', 'M7', 'P8'] as const
const FADE_SECONDS = 0.2
const SPAN_JOIN_SECONDS = 1
const HOLD_SECONDS = 0.25
export const LINGER_SECONDS = 2
const MIN_NOW_SECONDS = 0.12
const MIN_SEMITONES = 12
const FALL = 0.18

export function pitchClass(midi: number): number {
  return ((midi % 12) + 12) % 12
}

export function noteName(midi: number): string {
  return `${NAMES[pitchClass(midi)]}${Math.floor(midi / 12) - 1}`
}

export function transpose(notes: readonly Note[], semitones: number): Note[] {
  return notes.map((note) => ({ ...note, midi: note.midi + semitones }))
}

export function bisectRight(values: readonly number[], target: number): number {
  let low = 0
  let high = values.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (target < values[middle]) high = middle
    else low = middle + 1
  }
  return low
}

export function bisectLeft(values: readonly number[], target: number): number {
  let low = 0
  let high = values.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (values[middle] < target) low = middle + 1
    else high = middle
  }
  return low
}

export function noteRange(notes: readonly Note[]): [number, number] {
  const midi = notes.map((note) => note.midi).sort((a, b) => a - b)
  const last = midi.length - 1
  const low = midi[Math.floor(last * 0.02)]
  const high = midi[Math.ceil(last * 0.98)]
  const missing = MIN_SEMITONES - (high - low)
  return missing > 0 ? [low - missing / 2, high + missing / 2] : [low, high]
}

export function held(notes: readonly Note[], linger = 0): Held[] {
  const result: Held[] = []
  notes.forEach((note, index) => {
    let end = Math.max(note.end, note.start + MIN_NOW_SECONDS)
    const following = notes[index + 1]?.start ?? Infinity
    if (following < end || following - note.end < HOLD_SECONDS) end = following
    else end = Math.max(end, Math.min(following, note.end + linger))
    if (end > note.start) result.push({ start: note.start, end, midi: note.midi, order: index })
  })
  return result
}

export class Timeline {
  readonly entries: readonly Held[]
  private readonly starts: number[]

  constructor(entries: readonly Held[]) {
    this.entries = entries
    this.starts = entries.map((entry) => entry.start)
  }

  position(moment: number): number | null {
    const index = bisectRight(this.starts, moment) - 1
    return index >= 0 && moment < this.entries[index].end ? index : null
  }
}

export function visibleSpans(notes: readonly Note[], lead: number, trail: number): Span[] {
  const intervals = notes.map((note): Span => [Math.max(0, note.start - lead), note.end + trail]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const joined: [number, number][] = []
  for (const [start, end] of intervals) {
    const last = joined.at(-1)
    if (last && start - last[1] < SPAN_JOIN_SECONDS) last[1] = Math.max(last[1], end)
    else joined.push([start, end])
  }
  return joined
}

export function spanFade(spans: readonly Span[], moment: number): number {
  let low = 0
  let high = spans.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (spans[middle][0] <= moment) low = middle + 1
    else high = middle
  }
  const span = spans[low - 1]
  if (!span || moment > span[1]) return 0
  return Math.max(0, Math.min(1, (moment - span[0]) / FADE_SECONDS, (span[1] - moment) / FADE_SECONDS))
}

export function levelAt(scene: Scene, moment: number): number {
  if (scene.levels.length > 0) {
    const index = Math.floor(moment * scene.levelRate)
    return index >= 0 && index < scene.levels.length ? scene.levels[index] : 0
  }
  return scene.notes.some((note) => note.start <= moment && moment < note.end) ? 0.7 : 0
}

export function roundHalfEven(value: number): number {
  const floor = Math.floor(value)
  if (value - floor !== 0.5) return Math.round(value)
  return floor % 2 === 0 ? floor : floor + 1
}

export function pythonFixed(value: number, digits: number): string {
  const exact = value.toFixed(100)
  const cut = exact.indexOf('.') + 1 + digits
  const rest = exact.slice(cut)
  if (rest[0] !== '5' || !/^0*$/.test(rest.slice(1))) return value.toFixed(digits)
  const truncated = exact.slice(0, digits === 0 ? cut - 1 : cut)
  return Number(truncated.at(-1)) % 2 === 0 ? truncated : value.toFixed(digits)
}

export function stepText(previous: number | null, midi: number): string {
  const change = previous === null ? 0 : midi - previous
  if (change === 0) return '—'
  const size = Math.abs(change)
  const interval = size < INTERVALS.length ? ` · ${INTERVALS[size]}` : ''
  return `${change > 0 ? '+' : ''}${change}${interval} ${change > 0 ? '▲' : '▼'}`
}

export function tempo(notes: readonly Note[]): number | null {
  const gaps: number[] = []
  for (let index = 1; index < notes.length; index++) {
    const gap = notes[index].start - notes[index - 1].start
    if (gap >= 0.12 && gap <= 1.5) gaps.push(gap)
  }
  if (gaps.length < 4) return null
  gaps.sort((a, b) => a - b)
  const middle = gaps.length >> 1
  const median = gaps.length % 2 ? gaps[middle] : (gaps[middle - 1] + gaps[middle]) / 2
  let bpm = 60 / median
  while (bpm < 70) bpm *= 2
  while (bpm >= 180) bpm /= 2
  return roundHalfEven(bpm)
}

export function smoothed(scene: Scene, visible: readonly Span[]): Float64Array {
  const last = visible.reduce((end, span) => Math.max(end, span[1]), 0)
  const rate = scene.levelRate
  const count = Math.ceil(last * rate) + 1
  const result = new Float64Array(count)
  for (const [begin, end] of visible) {
    let smooth = 0
    for (let index = Math.floor(begin * rate); index < Math.min(count, Math.ceil(end * rate) + 1); index++) {
      const target = levelAt(scene, index / rate)
      smooth = target > smooth ? target : smooth * (1 - FALL) + target * FALL
      result[index] = smooth
    }
  }
  return result
}

export function levelBetween(levels: Float64Array, rate: number, moment: number): number {
  const spot = moment * rate
  const index = Math.floor(spot)
  if (index < 0 || index + 1 >= levels.length) return 0
  return levels[index] + (levels[index + 1] - levels[index]) * (spot - index)
}
