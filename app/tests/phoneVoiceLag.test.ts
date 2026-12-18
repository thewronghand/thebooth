import { beforeAll, describe, expect, it } from 'vitest'
import type { Take } from '@/features/practice/recording/songRecorder'
import type { SungFrame } from '@/features/practice/scoring/score'
import { ScoreSession } from '@/features/practice/scoring/scoreSession'
import { LONGEST_LAG_SECONDS, voiceLag } from '@/features/practice/scoring/voiceLag'
import { alignTakes, halfLags, shiftTakes } from '@/phone/recording/alignTakes'
import { phoneDesk } from '@/phone/recording/phoneDesk'
import type { RunJob } from '@/phone/recording/scoring/jobs'
import { resultOf, type SongResult } from '@/phone/recording/songResult'
import fixture from './fixtures/phoneScorePython.json'
import { FRAMES, localJobs, scenePcm, SECONDS, sourceOf, type SceneShape } from './phoneScene'

const RATE = 44100
const rows = fixture.notes as unknown as [number, number, number][]
const notes = rows.map(([start, end, midi]) => ({ start, end, midi }))
const plain: SceneShape = { shift: 0, speaker: 0, vocals: 0 }
const whole: Take[] = [{ frame: 0, frames: FRAMES, position: 0, semitones: 0, vocals: false }]
const silent = { numberOfChannels: 1, length: RATE, getChannelData: () => new Float32Array(RATE) } as unknown as AudioBuffer
let run: RunJob

function delayed(pcm: Int16Array<ArrayBuffer>, seconds: number): Int16Array<ArrayBuffer> {
  const shift = Math.round(seconds * RATE)
  return pcm.map((value, index) => index % 3 ? value : pcm[index - shift * 3] ?? 0)
}
async function resultWith(shape: SceneShape, lag: number): Promise<SongResult> {
  const tools = { run, decode: async () => ({ buffer: silent, gain: 1 }), shift: async () => silent }
  return resultOf({ notes: rows, subtitles: null } as unknown as Parameters<typeof resultOf>[0], whole, sourceOf(delayed(scenePcm(rows, shape), lag)), tools, () => {}, new AbortController().signal)
}
const valueOf = ({ final }: SongResult) => 'refusal' in final ? null : final.score.value
function framesOf(lateAt: (position: number) => number, up = 0): SungFrame[] {
  return Array.from({ length: SECONDS * 100 }, (_, index) => {
    const position = index / 100
    const note = notes.find(({ start, end }) => start <= position - lateAt(position) && position - lateAt(position) < end)
    return { position, semitones: 0, midi: note ? note.midi + up : null }
  })
}

describe('녹음이 반주보다 밀려도 부른 음으로 맞춘다', () => {
  beforeAll(async () => { run = await localJobs() })

  it('0.6초 밀린 녹음의 점수와 섞을 목소리 자리가 밀리지 않은 녹음과 같다', async () => {
    const onTime = await resultWith(plain, 0)
    const late = await resultWith(plain, 0.6)
    expect(valueOf(onTime)).toBeGreaterThan(80)
    expect(Math.abs(valueOf(late)! - valueOf(onTime)!)).toBeLessThanOrEqual(4)
    expect(late.segments[0].frame / RATE - late.segments[0].start / RATE).toBeCloseTo(0.6, 1)
    expect(late.halves).toHaveLength(1); late.halves[0].forEach((lag) => expect(lag).toBeCloseTo(0.6, 1))
    const from = Math.round(notes[0].start * RATE)
    const energy = ({ mix, start }: SongResult, first: number) => mix.voice.subarray(first - Math.round(start * RATE), first - Math.round(start * RATE) + 2205).reduce((sum, value) => sum + value ** 2, 0)
    expect(energy(late, from + 4410)).toBeGreaterThan(energy(onTime, from + 4410) * 0.5)
  })
  it('밀린 채로 2반음 높게 부르면 맞춘 뒤에도 낮은 점수다', async () => {
    const result = await resultWith({ ...plain, shift: 2 }, 0.6)
    expect(valueOf(result)).toBeLessThan(30)
  })
  it('부르지 않으면 맞추지 않고 점수도 내지 않는다', async () => {
    const result = await resultWith({ ...plain, shift: null }, 0.6)
    expect(result.final).toHaveProperty('refusal')
    expect(result.segments[0]).toMatchObject({ start: 0, frame: 0 })
  })
})

it('한 음만 내거나 조금만 부르면 값을 정하지 않는다', () => {
  expect(voiceLag(framesOf(() => 0).map((frame) => ({ ...frame, midi: 60 })), notes)).toBeNull()
  expect(voiceLag(framesOf(() => 0.6).slice(0, 500), notes)).toBeNull()
  const flat = notes.map((note, index) => ({ ...note, midi: index % 4 === 3 ? 67 : 60 }))
  expect(voiceLag(framesOf(() => 0).map((frame) => ({ ...frame, midi: 60 })), flat)).toBeNull()
})
it('1초가 넘게 밀려도 찾고, 범위 밖이면 끝값을 고르지 않는다', () => {
  for (const late of [0, 1.1, 1.5, 1.8]) expect(voiceLag(framesOf(() => late), notes)).toBeCloseTo(late, 1)
  for (const late of [LONGEST_LAG_SECONDS + 0.1, LONGEST_LAG_SECONDS + 0.3, -0.3]) expect(voiceLag(framesOf(() => late), notes)).toBeNull()
  expect(phoneDesk.tailSeconds).toBeGreaterThanOrEqual(LONGEST_LAG_SECONDS)
})
it('소리 나는 기기가 바뀐 묶음은 지연을 따로 찾는다', () => {
  const takes: Take[] = [{ ...whole[0], frames: FRAMES / 2, route: '스피커' }, { ...whole[0], frame: FRAMES / 2, frames: FRAMES / 2, position: SECONDS / 2, route: '이어폰' }]
  const f0 = framesOf((position) => position < SECONDS / 2 ? 0.2 : 1.5).map(({ midi }) => midi === null ? 0 : 440 * 2 ** ((midi - 69) / 12))
  const { takes: aligned, lags } = alignTakes(takes, notes, { hop: 0.01, f0 }, FRAMES, false)
  expect(lags[0]).toBeCloseTo(0.2, 1); expect(lags[1]).toBeCloseTo(1.5, 1)
  aligned.forEach(({ frame }, index) => expect((frame - takes[index].frame) / RATE).toBeCloseTo(lags[index]!, 2))
})
it('부르다 시간차를 맞추면 이미 찾은 지연을 또 빼지 않는다', () => {
  const session = new ScoreSession(notes, SECONDS, 0, true)
  const late = framesOf(() => 0.6)
  const fixed = framesOf(() => 0)
  late.slice(0, 1600).forEach((frame) => session.sing(frame, '이어폰'))
  fixed.slice(1600).forEach((frame) => session.sing(frame, '이어폰 0.6'))
  expect(session.score.value).toBeGreaterThan(90)
})
it('박자마다 다르게 늦으면 한 값으로 맞춰도 박자 점수가 깎인다', () => {
  const session = (lateAt: (position: number) => number) => {
    const sung = framesOf(lateAt)
    const lag = voiceLag(sung, notes) ?? 0
    const made = new ScoreSession(notes, SECONDS, 0, false)
    for (const frame of sung) made.sing({ ...frame, position: frame.position - lag })
    return made.score.value!
  }
  const steady = session(() => 0.6)
  expect(steady).toBeGreaterThan(90)
  expect(session((position) => Math.floor(position / 2) % 2 ? 0.6 : 0)).toBeLessThan(steady - 15)
})
it('부르는 동안 보이는 점수도 밀린 만큼 다시 매긴다', () => {
  const [followed, fixed] = [true, false].map((follows) => {
    const session = new ScoreSession(notes, SECONDS, 0, follows)
    for (const frame of framesOf(() => 0.6)) session.sing(frame)
    return session
  })
  expect(followed.score.value).toBeGreaterThan(90)
  expect(fixed.score.value).toBeLessThan(70)
  const points = followed.trail.points.filter(({ midi }) => midi !== null)
  expect(points.length).toBeGreaterThan(100)
  expect(points.every(({ position, midi }) => notes.some((note) => note.midi === midi && note.start - 0.03 <= position && position <= note.end + 0.03))).toBe(true)
})
it('조각을 밀면 녹음 밖으로 나간 곳은 잘리고 곡 자리는 그대로다', () => {
  const takes: Take[] = [{ frame: 0, frames: RATE * 2, position: 10, semitones: 0, vocals: false }, { frame: RATE * 2, frames: RATE, position: 30, semitones: 1, vocals: true }]
  expect(shiftTakes(takes, 0.5, RATE * 3)).toEqual([{ ...takes[0], frame: RATE / 2 }, { ...takes[1], frame: RATE * 2.5, frames: RATE / 2 }])
  expect(shiftTakes(takes, -0.1, RATE * 3)[0]).toMatchObject({ frame: 0, position: 10.1 })
})

it('묶음의 앞 절반과 뒤 절반에서 지연을 따로 찾아 노래 중에 벌어진 지연을 드러낸다', () => {
  const [early, late] = halfLags(framesOf((position) => position < SECONDS / 2 ? 0.3 : 0.6), notes)
  expect(early).toBeCloseTo(0.3, 1); expect(late).toBeCloseTo(0.6, 1)
  expect(halfLags(framesOf((position) => position < SECONDS / 2 ? 0.3 : 0.6).reverse(), notes)).toEqual([early, late])
  expect(halfLags(framesOf(() => 0.4).slice(0, 1200), notes)).toEqual([null, null])
})

