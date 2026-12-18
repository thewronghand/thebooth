import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadKernel, runJob, type RunJob } from '@/phone/recording/scoring/jobs'
import { hzOf, randomSource } from './voice'

const RATE = 44100
export const SECONDS = 24
export const FRAMES = SECONDS * RATE
const CHORDS = [[48, 55, 64], [45, 52, 60], [41, 48, 57], [43, 50, 59]]
const SUNG = [0.5, 1, 0.7, 0.45, 0.3, 0.2, 0.12, 0.08]
const ORIGINAL = [1, 0.4, 0.6, 0.2, 0.25, 0.1]
const UNEVEN = [0, 1, 0, -0.7, 0, 0.5, 2, 0]
const SCALE = 32767

export interface SceneShape { shift: number | null; speaker: number; vocals: number; uneven?: boolean; until?: number }
type Note = readonly [start: number, end: number, midi: number]

function addTone(out: Float64Array, start: number, end: number, midi: number, level: number, harmonics: readonly number[]): void {
  const first = Math.round(start * RATE)
  const count = Math.round((end - start) * RATE)
  for (let index = 0; index < count; index += 1) {
    const t = index / RATE
    const turns = hzOf(midi) * (t + 0.0018 * (1 - Math.cos(2 * Math.PI * 5.5 * t)) / (2 * Math.PI * 0.9))
    const shape = Math.min(1, t / 0.02, (end - start - t) / 0.02)
    let sum = 0
    for (let order = 0; order < harmonics.length; order += 1) sum += harmonics[order] * Math.sin(2 * Math.PI * (order + 1) * turns)
    out[first + index] += level * shape * sum
  }
}

function noise(seed: number): Float64Array {
  const random = randomSource(seed)
  return Float64Array.from({ length: FRAMES }, () => random() * 2 - 1)
}

export function scenePcm(notes: readonly Note[], { shift, speaker, vocals, uneven = false, until = SECONDS }: SceneShape): Int16Array<ArrayBuffer> {
  const played = [noise(1), noise(2)]
  for (const channel of played) for (let index = 0; index < FRAMES; index += 1) channel[index] *= 0.15 * Math.exp(-(index % (RATE / 2)) / (0.03 * RATE))
  for (let bar = 0; bar < SECONDS / 2; bar += 1) CHORDS[bar % 4].forEach((midi, voice) => played.forEach((channel, side) => addTone(channel, bar * 2, bar * 2 + 2, midi, (voice + side) % 2 ? 0.05 : 0.03, [1, 0.5, 0.3, 0.2])))
  for (const [start, end, midi] of notes) if (start < vocals) for (const channel of played) addTone(channel, start, end, midi, 0.06, ORIGINAL)
  const mic = noise(3).map((value) => value * 0.0005)
  const random = randomSource(4)
  if (speaker) for (const channel of played) for (let tap = 0; tap < 40; tap += 1) {
    const delay = Math.round(RATE * (0.08 + (tap ? 0.1 * random() : 0)))
    const gain = speaker * (tap ? 0.3 * (random() - 0.5) : 1)
    for (let index = delay; index < FRAMES; index += 1) mic[index] += gain * channel[index - delay]
  }
  if (shift !== null) notes.forEach(([start, end, midi], index) => { if (start < until) addTone(mic, start + (uneven && index % 3 === 2 ? 0.3 : 0), end, midi + shift + (uneven ? UNEVEN[index % UNEVEN.length] : 0), 0.08, SUNG) })
  const pcm = new Int16Array(FRAMES * 3)
  ;[mic, ...played].forEach((channel, at) => channel.forEach((value, index) => { pcm[index * 3 + at] = Math.round(Math.max(-1, Math.min(1, value)) * SCALE) }))
  return pcm
}

export async function localJobs(): Promise<RunJob> {
  const kernel = await loadKernel(readFileSync(resolve('src/renderer/src/phone/recording/scoring/echo.wasm')))
  return (async (kind, input) => runJob({ kind, input } as Parameters<typeof runJob>[0], kernel)) as RunJob
}

export const sourceOf = (pcm: Int16Array<ArrayBuffer>) => ({ frames: pcm.length / 3, read: async (first: number, count: number) => pcm.slice(first * 3, (first + count) * 3) })
