import { expect, it, vi } from 'vitest'
import { levelOf, MicTake, replayGain, TAKE_SECONDS } from '@/features/practice/mic/micTake'

it('가장 큰 소리는 꽉 차고 -60dB 아래와 무음은 비어 보인다', () => {
  expect(levelOf(1)).toBe(1); expect(levelOf(0.0316)).toBeCloseTo(0.5, 2); expect(levelOf(0.001)).toBeCloseTo(0, 9); expect(levelOf(0)).toBe(0)
})
it('작은 소리만 키워 들려주고 큰 소리는 줄이지 않는다', () => {
  expect(replayGain(new Float32Array([0.1, -0.25]))).toBe(2); expect(replayGain(new Float32Array([0.9]))).toBe(1); expect(replayGain(new Float32Array(4))).toBe(8)
})
it('50ms마다 그 사이 가장 큰 소리로 크기를 알린다', () => {
  const onLevel = vi.fn()
  const take = new MicTake(1000, onLevel)
  take.push(new Float32Array(25).fill(1)); expect(onLevel).not.toHaveBeenCalled()
  take.push(new Float32Array(25)); take.push(new Float32Array(50))
  expect(onLevel.mock.calls).toEqual([[1], [0]])
})
it('오래 말하면 마지막 10초만 순서대로 남긴다', () => {
  const take = new MicTake(100, () => {})
  for (let second = 0; second < 25; second += 1) take.push(new Float32Array(100).fill(second / 100))
  const samples = take.samples()
  expect(samples).toHaveLength(TAKE_SECONDS * 100); expect(samples[0]).toBeCloseTo(0.15, 6); expect(samples.at(-1)).toBeCloseTo(0.24, 6)
})
