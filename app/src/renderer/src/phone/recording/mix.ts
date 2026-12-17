import { RECORDED_RATE, type Take } from '@/features/practice/recording/songRecorder'

export interface Segment { start: number; end: number; frame: number; semitones: number }
export interface KeyRun { start: number; end: number; semitones: number }
type Pcm = Int16Array<ArrayBuffer>

const PCM_SCALE = 32767
const JOIN_FRAMES = 2
const VOICE_FADE = Math.round(0.015 * RECORDED_RATE)
const EDGE_FADE = Math.round(0.3 * RECORDED_RATE)
const LOUD_FRAMES = Math.round(0.05 * RECORDED_RATE)
const LOUD_SHARE = 1e-2
const MAX_VOICE_DB = 36
const CEILING = 10 ** (-1 / 20)
export const KEY_FADE = Math.round(0.03 * RECORDED_RATE)

const linear = (db: number) => 10 ** (db / 20)

export function segmentsOf(takes: readonly Take[]): Segment[] {
  let kept: Segment[] = []
  for (const { frame, frames, position, semitones } of takes) {
    const start = Math.round(position * RECORDED_RATE)
    const end = start + frames
    kept = [...kept.flatMap((old) => [
      ...(old.start < start ? [{ ...old, end: Math.min(old.end, start) }] : []),
      ...(old.end > end ? [{ ...old, start: Math.max(old.start, end), frame: old.frame + Math.max(old.start, end) - old.start }] : [])
    ]), { start, end, frame, semitones }]
  }
  return kept.filter((item) => item.end > item.start).sort((a, b) => a.start - b.start)
}

function continues(left: Segment, right: Segment): boolean {
  return Math.abs(right.start - left.end) <= JOIN_FRAMES && Math.abs(left.frame + left.end - left.start - right.frame) <= JOIN_FRAMES
}

export function placeVoice(voice: Int16Array, parts: readonly Segment[], origin: number, size: number): Pcm {
  const placed = new Int16Array(size)
  parts.forEach((part, index) => {
    const next = parts[index + 1]
    const joinsBefore = index > 0 && continues(parts[index - 1], part)
    const joinsAfter = next !== undefined && continues(part, next)
    const sound = voice.slice(part.frame, part.frame + (joinsAfter ? next.start : part.end) - part.start)
    const fade = Math.min(VOICE_FADE, Math.floor(sound.length / 2))
    for (let at = 0; at < fade; at += 1) {
      if (!joinsBefore) sound[at] *= at / fade
      if (!joinsAfter) sound[sound.length - 1 - at] *= at / fade
    }
    placed.set(sound.subarray(0, size - (part.start - origin)), part.start - origin)
  })
  return placed
}

export function keyRuns(parts: readonly Segment[]): KeyRun[] {
  const runs: KeyRun[] = []
  for (const { start, end, semitones } of parts) {
    const last = runs.at(-1)
    if (last?.semitones === semitones) { last.end = end; continue }
    if (last) last.end = start
    runs.push({ start, end, semitones })
  }
  return runs
}

export function loudness(length: number, sampleAt: (index: number) => number): number {
  const powers = Array.from({ length: Math.floor(length / LOUD_FRAMES) }, (_, frame) => {
    let sum = 0
    for (let index = frame * LOUD_FRAMES; index < (frame + 1) * LOUD_FRAMES; index += 1) sum += sampleAt(index) ** 2
    return sum / LOUD_FRAMES
  })
  const sorted = Float64Array.from(powers).sort()
  const floor = (sorted[Math.floor((sorted.length - 1) * 0.95)] ?? 0) * LOUD_SHARE
  const loud = powers.filter((power) => power > floor)
  return loud.length ? Math.sqrt(loud.reduce((sum, power) => sum + power, 0) / loud.length) : 0
}

export function voiceGain(sung: Int16Array, original: number): number {
  const mine = loudness(sung.length, (index) => sung[index] / PCM_SCALE)
  return mine > 0 && original > 0 ? Math.min(original / mine, linear(MAX_VOICE_DB)) : 1
}

export interface Mixable { backing: Int16Array; voice: Int16Array; gains: { backing: number; voice: number }; fadeIn: boolean }

export function mixer({ backing, voice, gains, fadeIn }: Mixable, voiceDb: number): (first: number, count: number) => [Float32Array, Float32Array] {
  const size = voice.length
  const fade = Math.min(EDGE_FADE, Math.floor(size / 2))
  const backingGain = gains.backing / PCM_SCALE
  const sungGain = gains.voice * linear(voiceDb) / PCM_SCALE
  const valueAt = (index: number, channel: number) => {
    const shape = Math.min(fadeIn ? index / fade : 1, (size - 1 - index) / fade, 1)
    return (backing[index * 2 + channel] * backingGain + voice[index] * sungGain) * shape
  }
  let peak = 0
  for (let index = 0; index < size; index += 1) peak = Math.max(peak, Math.abs(valueAt(index, 0)), Math.abs(valueAt(index, 1)))
  const gain = peak > CEILING ? CEILING / peak : 1
  return (first, count) => {
    const left = new Float32Array(count)
    const right = new Float32Array(count)
    for (let index = 0; index < count; index += 1) { left[index] = valueAt(first + index, 0) * gain; right[index] = valueAt(first + index, 1) * gain }
    return [left, right]
  }
}

const utf16 = (text: string): number[] => [0xff, 0xfe, ...text.split('').flatMap((unit) => [unit.charCodeAt(0) & 0xff, unit.charCodeAt(0) >> 8])]
const ascii = (text: string): number[] => [...text].map((letter) => letter.charCodeAt(0))

export function id3(title: string, artist: string | null): Uint8Array<ArrayBuffer> {
  const frames = ([['TIT2', title], ['TPE1', artist]] as const).flatMap(([name, text]) => {
    if (!text) return []
    const body = [1, ...utf16(text)]
    return [...ascii(name), ...[24, 16, 8, 0].map((shift) => body.length >> shift & 0xff), 0, 0, ...body]
  })
  return Uint8Array.from([...ascii('ID3'), 3, 0, 0, ...[21, 14, 7, 0].map((shift) => frames.length >> shift & 0x7f), ...frames])
}
