import { describe, expect, it } from 'vitest'
import { foldNear, isHit, rhythmOf, SongScore, type ScoreNote } from '@/features/practice/scoring/score'
import { SungTrail } from '@/features/practice/scoring/trail'

const NOTES: ScoreNote[] = [{ start: 1, end: 2, midi: 60 }, { start: 2, end: 2.5, midi: 64 }, { start: 3, end: 4.5, midi: 67 }]
type Singer = (position: number) => number | null
const correct = (shift = 0, notes = NOTES): Singer => (position) => { const note = notes.find(({ start, end }) => position >= start && position < end); return note ? note.midi + shift : null }
const silent: Singer = () => null
function run(score: SongScore, singer: Singer, from = 0, to = 5, semitones = 0) {
  for (let index = 1; from + index * 0.01 <= to + 1e-9; index += 1) { const position = from + index * 0.01; score.sing({ position, semitones, midi: singer(position) }) }
  return score.value
}
const scored = (singer: Singer, semitones = 0, notes = NOTES) => run(new SongScore(notes), singer, 0, 5, semitones)

describe('점수', () => {
  it('정답·옥타브 차이·1반음 차이는 만점, 2반음 이상이나 무음은 0점이다', () => {
    expect(scored(correct())).toBe(100)
    for (const shift of [-24, -12, 12, 1, -1, 11, 13]) expect(scored(correct(shift)), `${shift}`).toBe(100)
    for (const shift of [2, -2, 3, -3, 6]) expect(scored(correct(shift)), `${shift}`).toBe(0)
    expect(scored(silent)).toBe(0)
  })

  it('연습 키만큼 옮긴 음표와 비교하고, 중간에 바꾼 키는 그때부터 쓴다', () => {
    expect(scored(correct(3), 3)).toBe(100); expect(scored(correct(), 3)).toBe(0)
    const score = new SongScore(NOTES)
    run(score, correct(), 0, 2.6, 0)
    expect(run(score, correct(4), 2.6, 5, 4)).toBe(100)
  })

  it('음표 길이로 가중한다', () => {
    expect(scored((position) => position < 2.5 ? correct()(position) : null)).toBe(50)
    expect(scored((position) => position >= 2 && position < 2.5 ? correct()(position) : null)).toBe(Math.round(100 * 0.5 / 3))
  })

  it('지나간 음표만 세고, 아직 부르는 음표는 세지 않는다', () => {
    const score = new SongScore(NOTES)
    expect(run(score, silent, 0, 1.9)).toBeNull()
    expect(run(score, silent, 1.9, 2.4)).toBe(0)
    expect(run(new SongScore(NOTES), correct(), 0, 2.1)).toBe(100)
  })

  it('탐색으로 건너뛴 음표는 세지 않는다', () => {
    const score = new SongScore(NOTES)
    run(score, correct(), 0, 2.05)
    expect(run(score, correct(), 2.9, 5)).toBe(100)
    expect(score.results[1]).toBeNull()
  })

  it('되돌아가 다시 부르면 그 음표만 새 결과로 바뀐다', () => {
    const score = new SongScore(NOTES)
    run(score, correct())
    run(score, silent, 0.9, 2.02)
    expect(score.results.map((result) => result && isHit(result))).toEqual([false, true, true])
    expect(score.value).toBe(Math.round(100 * 2 / 3))
    expect(run(score, correct(), 0.9, 2.02)).toBe(100)
  })

  it('음표 끝자락으로 되돌아가면 앞서 부른 결과를 지우지 않는다', () => {
    const score = new SongScore(NOTES)
    run(score, correct())
    expect(run(score, silent, 1.9, 2)).toBe(100)
  })

  it('멈췄다가 같은 자리에서 이어 부르면 한 음표로 센다', () => {
    const score = new SongScore(NOTES)
    run(score, correct(), 0, 1.5); run(score, correct(), 1.49, 2)
    expect(score.results[0]?.heard).toBeCloseTo(1, 1)
    expect(score.value).toBe(100)
  })

  it('음표 앞부분에서 탐색으로 벗어났다가 뒤쪽으로 들어오면 새로 듣고 박자는 빼고 센다', () => {
    const score = new SongScore(NOTES)
    run(score, silent, 2.9, 3.2); run(score, correct(), 1.2, 1.4)
    run(score, correct(), 3.6, 4.6)
    expect(score.results[2]).toMatchObject({ rhythm: null }); expect(score.value).toBe(100)
  })

  it('곡보다 긴 마지막 음표는 곡 끝까지만 센다', () => {
    const score = new SongScore([{ start: 1, end: 3, midi: 60 }, { start: 2.5, end: 4, midi: 60 }], 2)
    expect(run(score, correct(0, [{ start: 1, end: 3, midi: 60 }]), 0.5, 1.995)).toBe(100)
    expect(score.notes).toEqual([{ start: 1, end: 2, midi: 60 }])
  })

  it('곡 끝에 붙은 마지막 음표도 센다', () => {
    const score = new SongScore([{ start: 1, end: 2, midi: 60 }])
    expect(run(score, correct(0, [{ start: 1, end: 2, midi: 60 }]), 0.5, 1.995)).toBe(100)
  })
})

describe('박자', () => {
  const late = (seconds: number): Singer => (position) => { const note = NOTES.find(({ start, end }) => position >= start && position < end); return note && position >= note.start + seconds ? note.midi : null }
  it('0.1초까지는 다 주고 0.3초에 0이 된다', () => {
    expect([0, 0.1, -0.1, 0.2, 0.3, -0.4].map((error) => Number(rhythmOf(error).toFixed(3)))).toEqual([1, 1, 1, 0.5, 0, 0])
  })
  it('늦게 들어가면 음정과 박자가 함께 깎인다', () => {
    const score = new SongScore(NOTES)
    run(score, late(0.2))
    for (const result of score.results) expect(Math.abs(result!.rhythm! - 0.5)).toBeLessThan(0.06)
    expect(Math.abs(score.value! - (80 * (3 - 0.6) / 3 + 10))).toBeLessThan(2)
  })
  it('쉬다가 일찍 들어가면 깎고, 앞 음을 이어 부른 것은 깎지 않는다', () => {
    const early = new SongScore([{ start: 1, end: 2, midi: 60 }])
    run(early, (position) => position > 0.8 && position < 2 ? 60 : null)
    expect(Math.abs(early.results[0]!.rhythm! - 0.5)).toBeLessThan(0.06)
    const held = new SongScore([{ start: 1, end: 2, midi: 60 }, { start: 2.2, end: 3, midi: 60 }])
    run(held, (position) => position >= 1 && position < 3 ? 60 : null)
    expect(held.results[1]?.rhythm).toBe(1)
  })
  it('음표 중간부터 들으면 박자는 매기지 않는다', () => {
    const score = new SongScore(NOTES)
    expect(run(score, correct(), 1.2, 2.02)).toBe(100)
    expect(score.results[0]?.rhythm).toBeNull()
  })
})

it('가까운 옥타브로 옮긴다', () => {
  expect([48, 60, 71, 53].map((midi) => foldNear(midi, 60))).toEqual([60, 60, 59, 65])
})

it('부른 자취는 키를 뺀 높이로 정답 가까이에 두고, 되돌아가면 뒤쪽을 지운다', () => {
  const trail = new SungTrail(NOTES)
  trail.add({ position: 1.5, semitones: 2, midi: 50 }); trail.add({ position: 3.5, semitones: 2, midi: null })
  expect(trail.points).toEqual([{ position: 1.5, midi: 60 }, { position: 3.5, midi: null }])
  trail.add({ position: 1.2, semitones: 0, midi: 60 })
  expect(trail.points).toEqual([{ position: 1.2, midi: 60 }])
})
