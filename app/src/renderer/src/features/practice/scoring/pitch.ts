export const HOP_SECONDS = 0.01
const LOWEST_HZ = 70
const HIGHEST_HZ = 1100
const TYPICAL_HZ = 250
const WINDOW_SECONDS = 0.025
const MIN_RATE = 16000
const CUTOFF_HZ = 4000
const FILTER_TAPS = 31
const DIP = 0.2
const QUIET_RMS = 0.003

export interface PitchFrame { time: number; midi: number | null }

export function midiOf(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440)
}

function lowPass(sampleRate: number): Float32Array {
  const middle = (FILTER_TAPS - 1) / 2
  const taps = Float32Array.from({ length: FILTER_TAPS }, (_, index) => {
    const x = 2 * CUTOFF_HZ / sampleRate * (index - middle)
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)
    return sinc * (0.5 - 0.5 * Math.cos(2 * Math.PI * (index + 1) / (FILTER_TAPS + 1)))
  })
  const sum = taps.reduce((total, value) => total + value, 0)
  return taps.map((value) => value / sum)
}

function deviation(samples: Float32Array): number {
  let sum = 0
  let square = 0
  for (const value of samples) { sum += value; square += value * value }
  const mean = sum / samples.length
  return Math.sqrt(Math.max(0, square / samples.length - mean * mean))
}

export class PitchTracker {
  private readonly step: number
  private readonly rate: number
  private readonly taps: Float32Array
  private readonly recent = new Float32Array(FILTER_TAPS)
  private readonly frame: Float32Array
  private readonly window: number
  private readonly longest: number
  private readonly shortest: number
  private readonly dips: Float64Array
  private readonly lag: number
  private received = 0
  private kept = 0
  private emitted = 0

  constructor(private readonly sampleRate: number, private readonly onFrame: (frame: PitchFrame) => void) {
    this.step = Math.max(1, Math.floor(sampleRate / MIN_RATE))
    this.rate = sampleRate / this.step
    this.taps = lowPass(sampleRate)
    this.window = Math.round(this.rate * WINDOW_SECONDS)
    this.longest = Math.ceil(this.rate / LOWEST_HZ)
    this.shortest = Math.floor(this.rate / HIGHEST_HZ)
    this.frame = new Float32Array(this.window + this.longest + 1)
    this.dips = new Float64Array(this.longest + 1)
    this.lag = (this.frame.length - (this.window + this.rate / TYPICAL_HZ) / 2) / this.rate + (FILTER_TAPS - 1) / 2 / sampleRate
  }

  push(samples: Float32Array, endTime: number): void {
    for (let index = 0; index < samples.length; index += 1) {
      this.recent[this.received % FILTER_TAPS] = samples[index]
      this.received += 1
      if (this.received % this.step !== 0) continue
      this.frame.copyWithin(0, 1)
      this.frame[this.frame.length - 1] = this.filtered()
      this.kept += 1
      if (this.kept < Math.round((this.emitted + 1) * this.rate * HOP_SECONDS)) continue
      this.emitted += 1
      const hz = this.kept < this.frame.length ? null : this.detect()
      this.onFrame({ time: endTime - (samples.length - 1 - index) / this.sampleRate - this.lag, midi: hz === null ? null : midiOf(hz) })
    }
  }

  private filtered(): number {
    let sum = 0
    for (let index = 0; index < FILTER_TAPS; index += 1) sum += this.taps[index] * this.recent[(this.received + index) % FILTER_TAPS]
    return sum
  }
  private detect(): number | null {
    if (deviation(this.frame) < QUIET_RMS) return null
    const { frame, dips, window } = this
    let running = 0
    dips[0] = 1
    for (let lag = 1; lag <= this.longest; lag += 1) {
      let sum = 0
      for (let index = 0; index < window; index += 1) {
        const change = frame[index] - frame[index + lag]
        sum += change * change
      }
      running += sum
      dips[lag] = running === 0 ? 1 : sum * lag / running
    }
    for (let lag = this.shortest; lag < this.longest; lag += 1) {
      if (dips[lag] >= DIP) continue
      while (lag + 1 < this.longest && dips[lag + 1] < dips[lag]) lag += 1
      return this.rate / this.refined(lag)
    }
    return null
  }
  private refined(lag: number): number {
    const before = this.dips[lag - 1]
    const here = this.dips[lag]
    const after = this.dips[lag + 1]
    const bend = before - 2 * here + after
    return bend <= 0 ? lag : lag + (before - after) / (2 * bend)
  }
}
