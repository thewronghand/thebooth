import { beforeAll, describe, expect, it } from 'vitest'
import { finalScore, NOT_CLEAN, NOT_HEARD, VOCALS_HEARD, type FinalScore, type Line } from '@/features/practice/recording/finalScore'
import type { Take } from '@/features/practice/recording/songRecorder'
import type { RunJob } from '@/phone/recording/scoring/jobs'
import { cleanVoice, readVoice } from '@/phone/recording/scoring/readVoice'
import fixture from './fixtures/phoneScorePython.json'
import { FRAMES, localJobs, scenePcm, SECONDS, sourceOf, type SceneShape } from './phoneScene'

interface Reading { speaker: boolean; clean: boolean; f0: number[] }
type Scored = Exclude<FinalScore, { refusal: string }>
const TOTAL_TOLERANCE = 3
const LINE_TOLERANCE = 8
const notes = fixture.notes.map(([start, end, midi]) => ({ start, end, midi }))
const lines: Line[] = [0, 4, 8, 12].map((at) => ({ start: notes[at].start, text: `${at + 1}번째` }))
const scenes = fixture.scenes as unknown as Record<string, SceneShape & { pc: Reading }>
let run: RunJob

function takesOf(vocals: number): Take[] {
  const cut = vocals * 44100
  return [{ frame: 0, frames: cut, position: 0, semitones: 0, vocals: true }, { frame: cut, frames: FRAMES - cut, position: vocals, semitones: 0, vocals: false }].filter(({ frames }) => frames > 0)
}
async function both(name: string): Promise<{ pc: FinalScore; phone: FinalScore; reading: Reading; expected: Reading }> {
  const { pc: expected, ...shape } = scenes[name]
  const reading = await readVoice(sourceOf(scenePcm(fixture.notes as unknown as [number, number, number][], shape)), run, () => {})
  const scoreOf = ({ speaker, clean, f0 }: Reading) => finalScore({ notes, takes: takesOf(shape.vocals), pitch: { hop: 0.01, f0 }, lines, speaker, clean })
  return { pc: scoreOf(expected), phone: scoreOf(reading), reading, expected }
}
function expectClose(phone: FinalScore, pc: FinalScore): asserts phone is Scored {
  expect(phone).not.toHaveProperty('refusal')
  const [a, b] = [phone as Scored, pc as Scored]
  expect(Math.abs(a.score.value - b.score.value)).toBeLessThanOrEqual(TOTAL_TOLERANCE)
  expect(Math.abs(a.share - b.share)).toBeLessThan(0.05)
  expect(a.sections.map(({ text, leaning }) => [text, leaning])).toEqual(b.sections.map(({ text, leaning }) => [text, leaning]))
  a.sections.forEach(({ score }, index) => {
    if (!score || !b.sections[index].score) { expect(score).toBe(b.sections[index].score); return }
    expect(Math.abs(score.value - b.sections[index].score.value)).toBeLessThanOrEqual(LINE_TOLERANCE)
  })
}

describe('폰에서 낸 점수는 PC가 같은 소리에서 낸 점수와 맞는다', () => {
  beforeAll(async () => { run = await localJobs() })

  it('이어폰을 끼고 부르면 빼기를 건너뛰고, 원래 마이크 소리를 남긴다', async () => {
    const kinds: string[] = []
    const counted: RunJob = (kind, input) => { kinds.push(kind); return run(kind, input) }
    const { pc, ...shape } = scenes.headphones
    const pcm = scenePcm(fixture.notes as unknown as [number, number, number][], shape)
    const reading = await readVoice(sourceOf(pcm), counted, () => {})
    expect(reading).toMatchObject({ speaker: false, clean: true })
    expect(kinds).not.toContain('widen')
    expect(reading.voice).toEqual(pcm.filter((_, index) => index % 3 === 0))
    const score = ({ f0 }: Reading) => finalScore({ notes, takes: takesOf(0), pitch: { hop: 0.01, f0 }, lines, speaker: false, clean: true })
    expectClose(score(reading), score(pc))
  })
  it('스피커로 부르면 튼 소리를 빼고 낸다', async () => {
    const { pc, phone, reading } = await both('speaker')
    expect(reading).toMatchObject({ speaker: true, clean: true })
    expectClose(phone, pc)
    expect(phone.score.value).toBeGreaterThan(80)
  })
  it('들쭉날쭉 부른 곳은 줄마다 같은 만큼 깎인다', async () => {
    const { pc, phone } = await both('uneven')
    expectClose(phone, pc)
    expect(phone.score.value).toBeGreaterThan(20); expect(phone.score.value).toBeLessThan(90)
  })
  it('내보낼 때 원래 음질로 다시 빼도 튼 소리가 줄고 목소리는 남는다', async () => {
    const shape = { ...scenes.speaker, pc: undefined }
    const notesOf = fixture.notes as unknown as [number, number, number][]
    const heard = scenePcm(notesOf, shape)
    const dry = scenePcm(notesOf, { ...shape, speaker: 0 })
    const cleaned = await cleanVoice(sourceOf(heard), run, () => {})
    const distance = (valueAt: (frame: number) => number) => Math.sqrt(Array.from({ length: FRAMES }, (_, frame) => (valueAt(frame) - dry[frame * 3]) ** 2).reduce((sum, value) => sum + value, 0))
    expect(distance((frame) => cleaned[frame])).toBeLessThan(distance((frame) => heard[frame * 3]) * 0.35)
  })
  it('절반만 부르면 남은 줄은 스피커 소리가 새어 들어와도 안 부름이다', async () => {
    const { pc, phone } = await both('first half')
    expectClose(phone, pc)
    expect(phone.sections.map(({ score }) => score !== null)).toEqual([true, true, false, false])
  })
  it('2반음 높게 부르면 낮은 점수와 높음 표시가 같다', async () => {
    const { pc, phone } = await both('two semitones up')
    expectClose(phone, pc)
    expect(phone.score.pitch).toBeLessThan(0.2)
    expect(phone.sections.map(({ leaning }) => leaning)).toEqual(['high', 'high', 'high', 'high'])
  })
  it('부르지 않으면 점수를 내지 않는다', async () => {
    const { pc, phone } = await both('not singing')
    expect(phone).toEqual(pc)
    expect([NOT_CLEAN, NOT_HEARD]).toContain((phone as { refusal: string }).refusal)
  })
  it('원곡 목소리를 스피커로 켜면 점수를 내지 않고, 중간에 끄면 끈 뒤만 낸다', async () => {
    expect((await both('vocals on')).phone).toEqual({ refusal: VOCALS_HEARD })
    const { pc, phone } = await both('vocals half')
    expectClose(phone, pc)
    expect(phone.vocalsSkipped).toBe(true)
    expect(phone.sections[0].start).toBeGreaterThanOrEqual(SECONDS / 2 - 1)
  })
})
