import { expect, it } from 'vitest'
import { HOP_SECONDS, midiOf, PitchTracker, type PitchFrame } from '@/features/practice/scoring/pitch'
import { gaussian, hzOf, randomSource, voice, withNoise } from './voice'

const QUANTUM = 128
function track(samples: Float32Array, sampleRate: number): PitchFrame[] {
  const frames: PitchFrame[] = []
  const tracker = new PitchTracker(sampleRate, (frame) => frames.push(frame))
  for (let at = 0; at < samples.length; at += QUANTUM) {
    const block = samples.subarray(at, at + QUANTUM)
    tracker.push(block, (at + block.length - 1) / sampleRate)
  }
  return frames
}
const settled = (frames: PitchFrame[]) => frames.filter((frame) => frame.time > 0.05)

it.each([44100, 48000])('%iHz 입력에서 80~1000Hz 목소리의 음높이를 20센트 안으로 잡는다', (sampleRate) => {
  for (const hz of [80, 110, 146.8, 220, 330, 440, 622.3, 880, 1000]) {
    const frames = settled(track(voice(hz, 0.6, sampleRate), sampleRate))
    expect(frames.length).toBeGreaterThan(45)
    for (const { midi } of frames) expect(Math.abs((midi ?? 0) - midiOf(hz)), `${hz}Hz`).toBeLessThan(0.2)
  }
})

it('잡음이 10dB 작게 섞여도 프레임 95% 이상이 반음의 절반 안이다', () => {
  const random = randomSource(7)
  for (const hz of [80, 110, 220, 440, 880, 1000]) {
    const frames = settled(track(withNoise(voice(hz, 1, 44100), 10, random), 44100))
    expect(frames.filter(({ midi }) => midi !== null && Math.abs(midi - midiOf(hz)) < 0.5).length / frames.length, `${hz}Hz`).toBeGreaterThan(0.95)
  }
})

it('무음·아주 작은 소리·잡음은 음으로 보지 않는다', () => {
  const random = randomSource(3)
  const hum = voice(120, 1, 44100, 0.001)
  const noise = Float32Array.from({ length: 44100 * 3 }, () => 0.1 * gaussian(random))
  for (const samples of [new Float32Array(44100), hum]) expect(track(samples, 44100).every(({ midi }) => midi === null)).toBe(true)
  const frames = track(noise, 44100)
  expect(frames.filter(({ midi }) => midi !== null).length / frames.length).toBeLessThan(0.01)
})

it('10ms 간격으로, 음이 바뀐 시각을 10ms 안으로 알린다', () => {
  const sampleRate = 44100
  for (const [before, after] of [[60, 64], [52, 57], [72, 69]]) {
    const samples = new Float32Array(sampleRate * 2)
    samples.set(voice(hzOf(before), 1, sampleRate)); samples.set(voice(hzOf(after), 1, sampleRate), sampleRate)
    const frames = settled(track(samples, sampleRate))
    for (let index = 1; index < frames.length; index += 1) expect(Math.abs(frames[index].time - frames[index - 1].time - HOP_SECONDS)).toBeLessThan(1e-4)
    const lastBefore = frames.filter(({ midi }) => midi !== null && Math.abs(midi - before) < 1).at(-1)!
    const firstAfter = frames.find(({ midi }) => midi !== null && Math.abs(midi - after) < 1)!
    expect(Math.abs((lastBefore.time + firstAfter.time) / 2 - 1)).toBeLessThan(0.01)
  }
})
