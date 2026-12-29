import type { Sound } from '@/features/editor/live/sound'

const BAND_RATE = 30
const BAND_COUNT = 32
const WAVE_RATE = 2000
const BEAT = 0.5

export function soundOf(seconds: number): Sound {
  const bands = new Uint8Array(Math.ceil(seconds * BAND_RATE) * BAND_COUNT)
  for (let index = 0; index < bands.length; index++) {
    const [frame, band] = [Math.floor(index / BAND_COUNT), index % BAND_COUNT]
    const beat = 1 - frame / BAND_RATE % BEAT
    bands[index] = Math.round(255 * Math.min(1, beat * (0.6 + 0.4 * Math.sin(band * 0.7 + frame * 0.13)) + (frame % 45 === 0 ? 1 : 0)))
  }
  const wave = Uint8Array.from({ length: Math.ceil(seconds * WAVE_RATE) }, (_, index) => Math.round(127.5 + 127.5 * Math.sin(index / WAVE_RATE * Math.PI * 2 * 110)))
  return {
    bands: { rate: BAND_RATE, count: BAND_COUNT, values: bands },
    wave: { rate: WAVE_RATE, values: wave },
    beats: { at: Array.from({ length: Math.ceil(seconds / BEAT) }, (_, index) => index * BEAT), firstBar: 2 }
  }
}
