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
})
