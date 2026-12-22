const QUIETEST_DB = -60
const LEVEL_SECONDS = 0.05
const REPLAY_PEAK = 0.5
const LARGEST_BOOST = 8
export const TAKE_SECONDS = 10

const peakOf = (samples: Float32Array) => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)

export function levelOf(peak: number): number {
  return Math.max(0, Math.min(1, 1 - 20 * Math.log10(peak) / QUIETEST_DB))
}

export function replayGain(samples: Float32Array): number {
  return Math.max(1, Math.min(LARGEST_BOOST, REPLAY_PEAK / peakOf(samples)))
}

export class MicTake {
  private parts: Float32Array[] = []
  private length = 0
  private peak = 0
  private measured = 0

  constructor(private readonly sampleRate: number, private readonly onLevel: (level: number) => void) {}

  push(samples: Float32Array): void {
    this.parts.push(samples)
    this.length += samples.length
    while (this.length - this.parts[0].length >= TAKE_SECONDS * this.sampleRate) this.length -= this.parts.shift()!.length
    this.peak = Math.max(this.peak, peakOf(samples))
    this.measured += samples.length
    if (this.measured < LEVEL_SECONDS * this.sampleRate) return
    this.onLevel(levelOf(this.peak))
    this.peak = 0
    this.measured = 0
  }
  samples(): Float32Array<ArrayBuffer> {
    const joined = new Float32Array(this.length)
    let at = 0
    for (const part of this.parts) { joined.set(part, at); at += part.length }
    return joined
  }
}
