import { describe, expect, it } from 'vitest'
import { finalScore, NOT_CLEAN, NOT_HEARD, TOO_SHORT, VOCALS_HEARD, type FinalScore, type RecordedPitch } from '@/features/practice/recording/finalScore'
import { RECORDED_RATE as RATE, type Take } from '@/features/practice/recording/songRecorder'
import { SongScore } from '@/features/practice/scoring/score'

const HOP = 0.01
const notes = Array.from({ length: 40 }, (_, index) => ({ start: index, end: index + 0.8, midi: 60 + index % 5 }))
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)
const target = (position: number) => notes.find((note) => position >= note.start - 0.001 && position < note.end)?.midi ?? null
const take = (frame: number, seconds: number, position: number, semitones = 0, vocals = false): Take => ({ frame: Math.round(frame * RATE), frames: Math.round(seconds * RATE), position, semitones, vocals })

function sung(takes: Take[], shift: (position: number, take: Take) => number | null): RecordedPitch {
  const end = Math.max(...takes.map(({ frame, frames }) => (frame + frames) / RATE))
  const f0 = Array.from({ length: Math.ceil(end / HOP) + 1 }, (_, index) => {
    const time = index * HOP
    const found = takes.find(({ frame, frames }) => time >= frame / RATE - 1e-9 && time < (frame + frames) / RATE)
    if (!found) return 0
    const position = found.position + time - found.frame / RATE
    const midi = target(position), offset = shift(position, found)
    return midi === null || offset === null ? 0 : hz(midi + found.semitones + offset)
  })
  return { hop: HOP, f0 }
}
const judge = (takes: Take[], shift: Parameters<typeof sung>[1], options: Partial<Parameters<typeof finalScore>[0]> = {}): FinalScore => finalScore({ notes, takes, pitch: sung(takes, shift), lines: [], speaker: false, clean: true, ...options })
function scored(result: FinalScore) { if ('refusal' in result) throw new Error(result.refusal); return result }

describe('최종 점수', () => {
  it('실시간 채점기에 같은 음을 넣은 점수와 같다', () => {
    const takes = [take(0, 40, 0)]
    const wobble = (position: number) => position % 7 < 2 ? 3 : 0
    const pitch = sung(takes, wobble)
    const live = new SongScore(notes)
    pitch.f0.forEach((value, index) => live.sing({ position: index * HOP, semitones: 0, midi: value ? 69 + 12 * Math.log2(value / 440) : null }))
    expect(scored(judge(takes, wobble)).score.value).toBe(live.value)
  })
  it('맞게 부르면 100점, 옥타브 아래도 100점, 2반음 틀리면 0점이다', () => {
    const takes = [take(0, 40, 0)]
    expect(scored(judge(takes, () => 0)).score.value).toBe(100)
    expect(scored(judge(takes, () => -12)).score.value).toBe(100)
    expect(scored(judge(takes, () => 2)).score.value).toBe(0)
  })
  it('키를 바꾸고 멈췄다 이어 불러도 그 순간의 키와 곡 시간으로 잰다', () => {
    const takes = [take(0, 10, 0), take(10, 10, 10, 4), take(20, 20, 20, -3)]
    expect(scored(judge(takes, () => 0))).toMatchObject({ score: { value: 100 }, share: 1 })
  })
  it('같은 곳을 다시 부르면 마지막에 부른 것으로 잰다', () => {
    const takes = [take(0, 40, 0), take(40, 20, 0)]
    const result = scored(judge(takes, (position, { frame }) => frame === 0 && position < 20 ? 4 : 0))
    expect(result.score.value).toBe(100); expect(result.sections.every(({ leaning }) => leaning === null)).toBe(true)
  })
  it('일부만 부르면 부른 음만 재고 얼마나 불렀는지 알린다', () => {
    const result = scored(judge([take(0, 10, 20)], () => 0))
    expect(result.score.value).toBe(100); expect(result.share).toBeCloseTo(0.25, 2)
    expect(result.sections.map(({ start }) => start)).toEqual([20])
  })
  it('가사가 있으면 줄마다, 없으면 15초마다 나누고 높게·낮게 부른 곳을 알린다', () => {
    const shift = (position: number) => position < 10 ? 3 : position < 20 ? -3 : 0
    const lines = [{ start: 0.1, text: '첫 줄' }, { start: 10.1, text: '둘째 줄' }, { start: 20.1, text: '셋째 줄' }]
    const result = scored(judge([take(0, 40, 0)], shift, { lines }))
    expect(result.sections.map(({ text, leaning, score }) => [text, leaning, score?.value])).toEqual([['첫 줄', 'high', 0], ['둘째 줄', 'low', 0], ['셋째 줄', null, 100]])
    expect(scored(judge([take(0, 40, 0)], () => 0)).sections.map(({ start }) => start)).toEqual([0, 15, 30])
  })
  it('거의 부르지 않은 줄은 높다·낮다고 하지 않는다', () => {
    const lines = [{ start: 0, text: '부른 줄' }, { start: 20, text: '쉰 줄' }]
    const result = scored(judge([take(0, 40, 0)], (position) => position < 20 ? 0 : position < 21 ? 4 : null, { lines }))
    expect(result.sections.map(({ leaning }) => leaning)).toEqual([null, null])
  })
  it('입을 다문 줄은 0점이 아니라 안 부름으로 두고, 부른 만큼에서 뺀다', () => {
    const lines = [0, 10, 20, 30].map((start) => ({ start, text: `${start}초 줄` }))
    const result = scored(judge([take(0, 20, 0), take(20, 20, 20, 2)], (position) => position >= 10 && position < 20 ? null : 0, { lines }))
    expect(result.sections.map(({ score, leaning }) => [score?.value ?? null, leaning])).toEqual([[100, null], [null, null], [100, null], [100, null]])
    expect(result.share).toBeCloseTo(0.75, 5); expect(result.score.value).toBe(75)
  })
  it('옆 음에서 넘친 소리 조각으로는 부른 줄이 되지 않는다', () => {
    const lines = [{ start: 0, text: '부른 줄' }, { start: 20, text: '쉰 줄' }]
    const result = scored(judge([take(0, 40, 0)], (position) => position < 20.1 ? 4 : null, { lines }))
    expect(result.sections[1]).toMatchObject({ score: null, leaning: null }); expect(result.share).toBeCloseTo(0.5, 5)
  })
  it('키를 바꿔 가며 건너뛰어 부르면 부른 음의 길이만큼만 센다', () => {
    const result = scored(judge([take(0, 5, 0, 1), take(5, 5, 20, -2), take(10, 5, 35, 5), take(15, 5, 0, 3)], () => 0))
    expect(result.share).toBeCloseTo(15 / 40, 5); expect(result.score.value).toBe(100)
  })
  it('너무 짧거나 목소리가 없거나 스피커 소리가 남으면 점수 대신 이유를 알린다', () => {
    expect(judge([take(0, 4, 0)], () => 0)).toEqual({ refusal: TOO_SHORT })
    expect(judge([take(0, 40, 0)], () => null)).toEqual({ refusal: NOT_HEARD })
    expect(judge([take(0, 40, 0)], () => 0, { clean: false })).toEqual({ refusal: NOT_CLEAN })
  })
  it('원곡 목소리를 스피커로 켠 곳은 점수에서 빼고, 이어폰이면 그대로 잰다', () => {
    const takes = [take(0, 20, 0), take(20, 20, 20, 0, true)]
    const shift = (position: number) => position < 20 ? 3 : 0
    expect(scored(judge(takes, shift, { speaker: true }))).toMatchObject({ score: { value: 0 }, vocalsSkipped: true })
    const all = scored(judge(takes, shift)); expect(all.vocalsSkipped).toBe(false); expect(all.score.value).toBeGreaterThan(30)
    expect(judge([take(0, 40, 0, 0, true)], () => 0, { speaker: true })).toEqual({ refusal: VOCALS_HEARD })
  })
})
