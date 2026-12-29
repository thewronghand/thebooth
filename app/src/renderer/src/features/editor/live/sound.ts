import type { SoundHit, SoundSource, SoundTone, VisualizerSound } from '@/lib/api'
import { bisectRight, roundHalfEven, tempo, type Note, type Scene } from './scene'

const BYTE = 255
const LIFT = 1.6
const TRIGGER_SAMPLES = 50
const BEATS_PER_BAR = 4
const STEADY_GAP = 0.1
const FALLBACK_BPM = 120

export interface Sound {
  bands?: { rate: number; count: number; values: Uint8Array }
  wave?: { rate: number; values: Uint8Array }
  beats?: { at: readonly number[]; firstBar: number }
  levels?: { rate: number; count: number; values: Uint8Array }
  pan?: { count: number; values: Uint8Array }
  stereo?: { rate: number; left: Uint8Array; right: Uint8Array }
  hits?: readonly SoundHit[]
  tones?: readonly SoundTone[]
}

function bytes(data: string): Uint8Array {
  return Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))
}

export function decodeSound(sound: VisualizerSound | undefined, source: SoundSource = 'both'): Sound | undefined {
  if (!sound) return undefined
  const { beats } = sound
  const { bands, wave, levels, pan, stereo, hits } = sound[source] ?? {}
  const tones = source === 'vocals' ? undefined : sound.mr?.tones
  return {
    ...(bands ? { bands: { rate: bands.rate, count: bands.count, values: bytes(bands.data) } } : {}),
    ...(wave ? { wave: { rate: wave.rate, values: bytes(wave.data) } } : {}),
    ...(levels ? { levels: { rate: levels.rate, count: levels.count, values: bytes(levels.data) } } : {}),
    ...(pan ? { pan: { count: pan.count, values: bytes(pan.data) } } : {}),
    ...(stereo ? { stereo: { rate: stereo.rate, left: bytes(stereo.left), right: bytes(stereo.right) } } : {}),
    ...(hits ? { hits } : {}),
    ...(tones ? { tones } : {}),
    ...(beats ? { beats: { at: beats.at, firstBar: beats.first_bar } } : {})
  }
}

export class Bands {
  readonly rate: number
  readonly count: number
  private readonly values: Uint8Array

  constructor({ bands }: Sound = {}) {
    this.rate = bands?.rate ?? 1
    this.count = bands?.count ?? 1
    this.values = bands?.values ?? new Uint8Array()
  }

  frame(index: number, band: number): number {
    return index < 0 ? 0 : ((this.values[index * this.count + band] ?? 0) / BYTE) ** LIFT
  }

  at(moment: number, band: number): number {
    const spot = moment * this.rate
    const index = Math.floor(spot)
    const before = this.frame(index, band)
    return before + (this.frame(index + 1, band) - before) * (spot - index)
  }

  curve(moment: number, place: number): number {
    const spot = place * (this.count - 1)
    const band = Math.min(Math.floor(spot), Math.max(0, this.count - 2))
    const part = spot - band
    const level = (offset: number) => this.at(moment, Math.min(this.count - 1, Math.max(0, band + offset)))
    return (level(-1) * (1 - part) ** 3 + level(0) * (3 * part ** 3 - 6 * part ** 2 + 4) +
      level(1) * (3 * (1 - part) ** 3 - 6 * (1 - part) ** 2 + 4) + level(2) * part ** 3) / 6
  }
}

export class Wave {
  readonly rate: number
  private readonly values: Uint8Array

  constructor({ wave }: Sound = {}) {
    this.rate = wave?.rate ?? 1
    this.values = wave?.values ?? new Uint8Array()
  }

  sample(index: number): number {
    const value = this.values[index]
    return value === undefined ? 0 : value / BYTE * 2 - 1
  }

  steadyStart(moment: number): number {
    const now = Math.floor(moment * this.rate)
    for (let index = now; index > now - TRIGGER_SAMPLES; index--) {
      if (this.sample(index - 1) < 0 && this.sample(index) >= 0) return index
    }
    return now
  }
}

export class Beats {
  readonly bpm: number
  private readonly at: readonly number[]
  private readonly gap: number
  private readonly offset: number

  constructor(notes: readonly Note[], { beats }: Sound = {}) {
    if (beats && beats.at.length > 1) {
      this.at = beats.at
      const gaps = beats.at.slice(1).map((time, index) => time - beats.at[index]).sort((a, b) => a - b)
      const middle = gaps[gaps.length >> 1]
      const steady = gaps.filter((gap) => Math.abs(gap - middle) <= middle * STEADY_GAP)
      this.gap = steady.reduce((sum, gap) => sum + gap, 0) / steady.length
      this.offset = (BEATS_PER_BAR - beats.firstBar) % BEATS_PER_BAR
    } else {
      this.at = [0]
      this.gap = 60 / (tempo(notes) ?? FALLBACK_BPM)
      this.offset = 0
    }
    this.bpm = roundHalfEven(60 / this.gap)
  }

  bar(moment: number): number {
    const index = Math.max(0, bisectRight(this.at, moment) - 1)
    const start = this.at[index]
    const length = (this.at[index + 1] ?? start + this.gap) - start
    const beat = index + (moment - start) / length + this.offset
    return Math.max(0, beat / BEATS_PER_BAR)
  }
}

export function tempoOf({ notes, sound }: Scene): number | null {
  return sound?.beats ? new Beats(notes, sound).bpm : tempo(notes)
}
