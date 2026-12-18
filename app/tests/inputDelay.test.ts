import { expect, it } from 'vitest'
import { InputDelay } from '@/features/practice/mic/inputDelay'

const CAPTURE_RATE = 48000
const CONTEXT_RATE = 44100

function voice(seconds: number, seed: number): Float32Array {
  let state = seed
  const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648 }
  const samples = new Float32Array(seconds * CAPTURE_RATE)
  let level = 0.1
  for (let index = 0; index < samples.length; index += 1) {
    if (index % 960 === 0) level = 10 ** (-3 * random())
    samples[index] = level * (random() - 0.5)
  }
  return samples
}
function resampled(samples: Float32Array, from: number, to: number): Float32Array {
  return Float32Array.from({ length: Math.floor(samples.length / from * to) }, (_, index) => samples[Math.min(samples.length - 1, Math.round(index * from / to))])
}
function feed(delay: InputDelay, captured: Float32Array, arrived: Float32Array, lag: (seconds: number) => number, from = 0, to = captured.length / CAPTURE_RATE): void {
  for (let start = Math.round(from * CAPTURE_RATE); start < to * CAPTURE_RATE; start += 480) delay.captured(start / CAPTURE_RATE * 1000, captured.subarray(start, start + 480), CAPTURE_RATE)
  for (let start = Math.round(from * CONTEXT_RATE); start < to * CONTEXT_RATE; start += 8192) delay.received((start / CONTEXT_RATE + lag(start / CONTEXT_RATE)) * 1000, arrived.subarray(start, start + 8192), CONTEXT_RATE)
}

it('워클릿에 닿은 목소리가 들린 시각보다 늦은 만큼을 표본 속도가 달라도 찾는다', () => {
  const sung = voice(8, 1)
  const delay = new InputDelay()
  feed(delay, sung, resampled(sung, CAPTURE_RATE, CONTEXT_RATE), () => 0.37)
  expect(delay.measure()).toBeCloseTo(0.37, 2)
})

it('도중에 지연이 40ms 늘면 새 값을 따라간다', () => {
  const sung = voice(16, 2)
  const arrived = resampled(sung, CAPTURE_RATE, CONTEXT_RATE)
  const delay = new InputDelay()
  feed(delay, sung, arrived, () => 0.4, 0, 8)
  expect(delay.measure()).toBeCloseTo(0.4, 2)
  feed(delay, sung, arrived, () => 0.44, 8, 16)
  expect(delay.measure()).toBeCloseTo(0.44, 2)
})

it('두 소리가 서로 다르거나 조용하거나 너무 짧으면 값을 내지 않는다', () => {
  const unrelated = new InputDelay()
  feed(unrelated, voice(8, 3), resampled(voice(8, 4), CAPTURE_RATE, CONTEXT_RATE), () => 0.37)
  expect(unrelated.measure()).toBeNull()
  const quiet = new InputDelay()
  feed(quiet, new Float32Array(8 * CAPTURE_RATE), new Float32Array(8 * CONTEXT_RATE), () => 0.37)
  expect(quiet.measure()).toBeNull()
  const short = voice(1, 5)
  const brief = new InputDelay()
  feed(brief, short, resampled(short, CAPTURE_RATE, CONTEXT_RATE), () => 0.37)
  expect(brief.measure()).toBeNull()
  expect(new InputDelay().measure()).toBeNull()
})
