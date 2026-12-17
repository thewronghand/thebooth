import { crossSpectrum, Fft } from './fft'

export interface EchoKernel {
  memory: WebAssembly.Memory
  input_at: () => number
  output_at: () => number
  solve: (frames: number, channels: number, taps: number, passes: number) => void
}
export interface EchoBlock {
  rate: number
  mic: Float32Array<ArrayBuffer>
  played: Float32Array<ArrayBuffer>[]
  warm: number
}

const WINDOW_SECONDS = 0.046
const BLOCK_SECONDS = 8
const TAIL_SECONDS = 0.25
const LEAD_SECONDS = 0.012
const MAX_DELAY_SECONDS = 1
const PASSES = 2
const SILENCE = 1e-5
const MIN_FADE = 1e-3

export interface EchoSpan { start: number; end: number; begin: number; playedFrom: number }

export function echoSpans(size: number, rate: number): EchoSpan[] {
  const block = Math.round(BLOCK_SECONDS * rate)
  const warm = Math.round((TAIL_SECONDS + WINDOW_SECONDS) * rate)
  const step = block / 2
  return Array.from({ length: Math.max(1, Math.ceil((size - step) / step)) }, (_, index) => {
    const start = index * step
    const begin = Math.max(0, start - warm)
    return { start, end: Math.min(size, start + block), begin, playedFrom: begin - Math.round(MAX_DELAY_SECONDS * rate) }
  })
}

export function fadeOf(length: number): Float32Array {
  return Float32Array.from({ length }, (_, index) => Math.max(MIN_FADE, 0.5 - 0.5 * Math.cos(2 * Math.PI * (index + 1) / (length + 1))))
}

export class EchoSum {
  private readonly sum: Float32Array<ArrayBuffer>
  private readonly total: Float32Array<ArrayBuffer>
  constructor(size: number) { this.sum = new Float32Array(size); this.total = new Float32Array(size) }
  add(start: number, echo: Float32Array): void {
    const fade = fadeOf(echo.length)
    for (let index = 0; index < echo.length; index += 1) {
      this.sum[start + index] += echo[index] * fade[index]
      this.total[start + index] += fade[index]
    }
  }
  result(): Float32Array<ArrayBuffer> {
    for (let index = 0; index < this.sum.length; index += 1) this.sum[index] /= Math.max(this.total[index], 1e-6)
    return this.sum
  }
}

const audible = (sound: Float32Array): boolean => sound.some((value) => Math.abs(value) > SILENCE)

function delayOf(mic: Float32Array, played: Float32Array, rate: number): number {
  const fft = new Fft(2 ** Math.ceil(Math.log2(mic.length * 2)))
  const re = new Float64Array(fft.size)
  const im = new Float64Array(fft.size)
  re.set(mic); im.set(played)
  fft.run(re, im)
  const [crossRe, crossIm] = crossSpectrum(re, im)
  let top = 0
  for (let index = 0; index < fft.size; index += 1) top = Math.max(top, Math.hypot(crossRe[index], crossIm[index]))
  for (let index = 0; index < fft.size; index += 1) {
    const gain = 1 / (Math.hypot(crossRe[index], crossIm[index]) + 1e-3 * top + 1e-20)
    crossRe[index] *= gain; crossIm[index] *= gain
  }
  fft.run(crossRe, crossIm, true)
  let best = 0
  for (let index = 1; index < MAX_DELAY_SECONDS * rate; index += 1) if (Math.abs(crossRe[index]) > Math.abs(crossRe[best])) best = index
  return best
}

class Spectra {
  readonly frames: number
  private readonly fft: Fft
  private readonly shape: Float64Array
  constructor(private readonly length: number, private readonly window: number, private readonly hop: number) {
    this.frames = Math.ceil(length / hop) + 1
    this.fft = new Fft(window)
    this.shape = Float64Array.from({ length: window }, (_, index) => 0.5 - 0.5 * Math.cos(2 * Math.PI * index / window))
  }
  get bins(): number { return this.window / 2 + 1 }

  of(sound: Float32Array): [Float32Array, Float32Array] {
    const { bins, frames, window, shape } = this
    const outRe = new Float32Array(bins * frames)
    const outIm = new Float32Array(bins * frames)
    const re = new Float64Array(window)
    const im = new Float64Array(window)
    for (let frame = 0; frame < frames; frame += 1) {
      const first = frame * this.hop - window / 2
      for (let index = 0; index < window; index += 1) re[index] = (sound[first + index] ?? 0) * shape[index] * 2 / window
      im.fill(0)
      this.fft.run(re, im)
      for (let bin = 0; bin < bins; bin += 1) { outRe[bin * frames + frame] = re[bin]; outIm[bin * frames + frame] = im[bin] }
    }
    return [outRe, outIm]
  }
  sound(inRe: Float32Array, inIm: Float32Array): Float32Array<ArrayBuffer> {
    const { bins, frames, window, shape } = this
    const sum = new Float64Array(frames * this.hop + window)
    const weight = new Float64Array(sum.length)
    const re = new Float64Array(window)
    const im = new Float64Array(window)
    for (let frame = 0; frame < frames; frame += 1) {
      for (let bin = 0; bin < bins; bin += 1) {
        re[bin] = inRe[bin * frames + frame]
        im[bin] = inIm[bin * frames + frame]
        if (bin > 0 && bin < bins - 1) { re[window - bin] = re[bin]; im[window - bin] = -im[bin] }
      }
      this.fft.run(re, im, true)
      for (let index = 0; index < window; index += 1) {
        sum[frame * this.hop + index] += re[index] * shape[index] * window / 2
        weight[frame * this.hop + index] += shape[index] ** 2
      }
    }
    return Float32Array.from({ length: this.length }, (_, index) => sum[index + window / 2] / Math.max(weight[index + window / 2], 1e-8))
  }
}

export function echoIn(kernel: EchoKernel, { rate, mic, played, warm }: EchoBlock): Float32Array<ArrayBuffer> {
  const size = mic.length
  if (size <= Math.round((TAIL_SECONDS + WINDOW_SECONDS) * rate) || !audible(mic) || !played.some(audible)) return new Float32Array(size - warm)
  const ahead = played[0].length - size
  const mono = new Float32Array(size)
  for (const channel of played) for (let index = 0; index < size; index += 1) mono[index] += channel[ahead + index] / played.length
  const shift = Math.max(0, delayOf(mic, mono, rate) - Math.round(LEAD_SECONDS * rate))
  const window = 2 ** Math.round(Math.log2(WINDOW_SECONDS * rate))
  const hop = window / 4
  const taps = Math.round(TAIL_SECONDS * rate / hop) + 1
  const spectra = new Spectra(size, window, hop)
  const { frames, bins } = spectra
  const heard = spectra.of(mic)
  const early = played.map((channel) => spectra.of(channel.subarray(ahead - shift, ahead - shift + size)))
  const rows = [heard, ...early].flat()
  const input = new Float32Array(kernel.memory.buffer, kernel.input_at(), rows.length * frames)
  const output = new Float32Array(kernel.memory.buffer, kernel.output_at(), 2 * frames)
  const [echoRe, echoIm] = [new Float32Array(bins * frames), new Float32Array(bins * frames)]
  for (let bin = 0; bin < bins; bin += 1) {
    const from = bin * frames
    rows.forEach((row, index) => input.set(row.subarray(from, from + frames), index * frames))
    kernel.solve(frames, played.length, taps, PASSES)
    echoRe.set(output.subarray(0, frames), from)
    echoIm.set(output.subarray(frames), from)
  }
  return spectra.sound(echoRe, echoIm).slice(warm)
}
