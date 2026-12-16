import { expect, it } from 'vitest'
import { findRoundTrip, testTone } from '@/features/practice/scoring/roundTrip'
import { gaussian, randomSource } from './voice'

const RATE = 44100
const STARTS = [0, 1, 2, 3, 4].map((index) => 5000 + index * Math.round(0.8 * RATE))
function recording(delays: (number | null)[], level: number, noise: number): Float32Array {
  const random = randomSource(11)
  const samples = Float32Array.from({ length: STARTS[4] + RATE }, () => noise * gaussian(random))
  const tone = testTone(RATE)
  delays.forEach((delay, index) => { if (delay !== null) tone.forEach((value, at) => { samples[STARTS[index] + Math.round(delay * RATE) + at] += value * level }) })
  return samples
}

it.each([0.005, 0.043, 0.21, 0.65])('%f초 늦은 시험음을 잡음 속에서도 1ms 안으로 찾는다', (delay) => {
  expect(Math.abs(findRoundTrip(recording(Array(5).fill(delay), 0.02, 0.01), STARTS, RATE)! - delay)).toBeLessThan(0.001)
})
it('시험음이 안 들리거나 절반 넘게 어긋나면 값을 내지 않는다', () => {
  expect(findRoundTrip(new Float32Array(STARTS[4] + RATE), STARTS, RATE)).toBeNull()
  expect(findRoundTrip(recording(Array(5).fill(null), 0, 0.05), STARTS, RATE)).toBeNull()
  expect(findRoundTrip(recording([0.1, 0.2, 0.3, 0.4, 0.5], 0.1, 0.001), STARTS, RATE)).toBeNull()
  expect(findRoundTrip(recording([0.1, 0.1, 0.1, null, 0.5], 0.1, 0.001), STARTS, RATE)).toBeCloseTo(0.1, 3)
})
