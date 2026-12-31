import { describe, expect, it } from 'vitest'
import { guideReferenceLevel, guideTrack, synthGuide, type GuideNote } from '@/features/practice/engine/guide'
import fixture from './fixtures/guidePython.json'

const { length, stride, sample_rate: rate } = fixture
const notes = fixture.notes as unknown as GuideNote[]
const vocals = [
  Float32Array.from({ length }, (_, index) => 0.3 * Math.sin(2 * Math.PI * 200 * index / rate)),
  Float32Array.from({ length }, (_, index) => 0.1 * Math.cos(2 * Math.PI * 330 * index / rate))
]

function furthest(actual: Float32Array, expected: number[]): number {
  return Math.max(...expected.map((value, index) => Math.abs(actual[index * stride] - value)))
}

describe('연습 모드 가이드는 처리 엔진(Python)의 가이드와 같다', () => {
  it.each(fixture.keys)('합성한 소리와 보컬에 맞춘 음량: $semitones반음', ({ semitones, synth, track }) => {
    expect(furthest(synthGuide(notes, length, semitones, rate), synth)).toBeLessThan(1e-6)
    const level = guideReferenceLevel(notes, vocals, rate)
    expect(furthest(guideTrack(notes, length, semitones, rate, level), track)).toBeLessThan(1e-4)
  })

  it('음표가 없거나 보컬이 무음이면 소리를 내지 않는다', () => {
    const silence = [new Float32Array(length)]
    expect(guideReferenceLevel(notes, silence, rate)).toBe(0)
    expect(guideTrack(notes, length, 0, rate, 0).every((value) => value === 0)).toBe(true)
    expect(guideTrack([], length, 0, rate, 1).every((value) => value === 0)).toBe(true)
  })

  it('곡 끝을 넘는 음은 잘린다', () => {
    const short = synthGuide([[0.5, 2, 69]], rate, 0, rate)
    expect(short).toHaveLength(rate)
    expect(Math.abs(short[rate - 1])).toBeGreaterThan(0)
  })

  it('바로 이어지는 같은 음은 앞 음이 0까지 줄고 나서 다시 시작하고, 다른 높이나 떨어진 음은 그대로 꼬리를 남긴다', () => {
    const peak = (sound: Float32Array, from: number, to: number) => sound.slice(Math.trunc(from * rate), Math.trunc(to * rate)).reduce((most, value) => Math.max(most, Math.abs(value)), 0)
    const alone = synthGuide([[0.1, 0.5, 69]], rate, 0, rate)
    const pair = (next: GuideNote) => synthGuide([[0.1, 0.5, 69], next], rate, 0, rate)
    const repeated = pair([0.5, 0.9, 69])
    expect(peak(repeated, 0.499, 0.5)).toBeLessThan(peak(alone, 0.47, 0.48) * 0.1)
    expect(peak(repeated, 0.47, 0.48)).toBeCloseTo(peak(alone, 0.47, 0.48), 5)
    expect(peak(repeated, 0.52, 0.55)).toBeCloseTo(peak(alone, 0.2, 0.23), 1)
    for (const next of [[0.5, 0.9, 71], [0.6, 0.9, 69]] as const) expect(peak(pair(next), 0.49, 0.5)).toBeCloseTo(peak(alone, 0.49, 0.5), 5)
    expect(peak(pair([0.54, 0.9, 69]), 0.539, 0.54)).toBeLessThan(peak(alone, 0.53, 0.54) * 0.5)
  })
})
