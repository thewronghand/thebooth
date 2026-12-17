import { expect, it, vi } from 'vitest'
import type { HeardSpan } from '@/features/practice/engine/practiceEngine'
import { SteadyDelay } from '@/features/practice/mic/steadyDelay'
import { RECORDED_RATE as RATE, SongRecorder, type RecordingSink } from '@/features/practice/recording/songRecorder'

const CHUNK = 8192
function made(append: RecordingSink['append'] = async () => {}) {
  const parts: Int16Array[] = []
  const sink = { start: vi.fn(async () => 'id'), append: vi.fn(async (id: string, part: Uint8Array<ArrayBuffer>) => { await append(id, part); parts.push(new Int16Array(part.buffer)) }), discard: vi.fn(async () => {}) }
  const failed = vi.fn()
  return { recorder: new SongRecorder(sink, failed), sink, failed, parts }
}
const chunk = (index: number, value = index) => ({ at: index * CHUNK, pcm: new Int16Array(CHUNK * 3).fill(value) })
function heard(stretches: HeardSpan[]) {
  return (start: number, end: number): HeardSpan[] => stretches.flatMap((item) => {
    const from = Math.max(start, item.from), until = Math.min(end, item.until)
    return until > from ? [{ ...item, from, until, position: item.position + from - item.from }] : []
  })
}
const seconds = (frames: number) => frames / RATE

it('이어서 부른 동안은 한 조각으로 잇고, 부른 순간은 장치 지연만큼 앞당긴다', async () => {
  const { recorder, parts } = made()
  const song = heard([{ from: 0, until: Infinity, position: 10, semitones: 0, vocals: false }])
  for (let index = 2; index < 12; index += 1) recorder.add(chunk(index), 0.1, song)
  const recording = await recorder.finish()
  expect(recording?.takes).toHaveLength(1)
  expect(recording!.takes[0]).toMatchObject({ frame: 0, frames: CHUNK * 10, semitones: 0 })
  expect(recording!.takes[0].position).toBeCloseTo(10 + seconds(CHUNK * 2) - 0.1, 5)
  expect(parts.reduce((sum, part) => sum + part.length, 0)).toBe(CHUNK * 10 * 3)
  expect(parts[0][0]).toBe(2); expect(parts.at(-1)!.at(-1)).toBe(11)
})

it('멈춘 동안은 쓰지 않고, 키를 바꾸거나 자리를 옮기면 녹음 안의 자리와 곡 시간을 새로 잇는다', async () => {
  const { recorder } = made()
  const key = seconds(CHUNK * 1.5), stop = seconds(CHUNK * 3), again = seconds(CHUNK * 8)
  const song = heard([
    { from: 0, until: key, position: 0, semitones: 0, vocals: false },
    { from: key, until: stop, position: key, semitones: 2, vocals: false },
    { from: again, until: Infinity, position: 0, semitones: 2, vocals: false }
  ])
  for (let index = 0; index < 10; index += 1) recorder.add(chunk(index), 0, song)
  expect((await recorder.finish())!.takes.map(({ position, ...take }) => ({ ...take, position: Math.round(position * RATE) }))).toEqual([
    { frame: 0, frames: CHUNK * 1.5, position: 0, semitones: 0, vocals: false },
    { frame: CHUNK * 1.5, frames: CHUNK * 1.5, position: CHUNK * 1.5, semitones: 2, vocals: false },
    { frame: CHUNK * 3, frames: CHUNK * 2, position: 0, semitones: 2, vocals: false }
  ])
})

it('10분을 불러도 화면에는 1초 남짓만 쥐고 있다', async () => {
  const { recorder, sink } = made()
  const song = heard([{ from: 0, until: Infinity, position: 0, semitones: 0, vocals: false }])
  let held = 0, most = 0
  for (let index = 0; index < 600 * RATE / CHUNK; index += 1) {
    const before = sink.append.mock.calls.length
    recorder.add({ at: index * CHUNK, pcm: new Int16Array(CHUNK * 3) }, 0, song)
    held += CHUNK; await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    if (sink.append.mock.calls.length > before) held = 0
    most = Math.max(most, held)
  }
  expect(seconds(most)).toBeLessThan(1.5)
  expect((await recorder.finish())!.takes).toHaveLength(1)
})

it('쓰지 못하면 한 번 알리고 멈추며, 끝낼 때 실패를 숨기지 않는다', async () => {
  const { recorder, failed } = made(async () => { throw new Error('공간 부족') })
  const song = heard([{ from: 0, until: Infinity, position: 0, semitones: 0, vocals: false }])
  for (let index = 0; index < 30; index += 1) { recorder.add(chunk(index), 0, song); await Promise.resolve() }
  await new Promise((resolve) => { setTimeout(resolve, 0) })
  expect(failed).toHaveBeenCalledOnce()
  await expect(recorder.finish()).rejects.toThrow('공간 부족')
})

it('아무것도 부르지 않았으면 녹음을 만들지 않고, 버리면 쓰던 녹음을 지운다', async () => {
  const silent = made()
  silent.recorder.add(chunk(0), 0, () => [])
  expect(await silent.recorder.finish()).toBeNull(); expect(silent.sink.start).not.toHaveBeenCalled()
  const { recorder, sink } = made()
  const song = heard([{ from: 0, until: Infinity, position: 0, semitones: 0, vocals: false }])
  for (let index = 0; index < 12; index += 1) recorder.add(chunk(index), 0, song)
  await recorder.discard()
  expect(sink.discard).toHaveBeenCalledWith('id')
})

it('장치 지연이 흔들려도 조각이 갈라지지 않고, 지연이 정말 바뀌면 따라간다', async () => {
  const song = heard([{ from: 0, until: Infinity, position: 0, semitones: 0, vocals: false }])
  const sung = async (measured: (index: number) => number) => {
    const { recorder } = made()
    const steady = new SteadyDelay()
    for (let index = 2; index < 60 * RATE / CHUNK; index += 1) recorder.add(chunk(index), steady.at(measured(index)), song)
    return (await recorder.finish())!.takes
  }
  expect(await sung((index) => 0.1 + [0, 0.0025, 0.008, -0.005][index % 4])).toHaveLength(1)
  const moved = await sung((index) => index < 100 ? 0.02 : 0.2)
  expect(moved).toHaveLength(2); expect(moved[1].position).toBeCloseTo(seconds(100 * CHUNK) - 0.2, 5)
})

it('중간에 쓰지 못하면 쓴 데까지만 남기고, 그 뒤 조각은 쓰지 않는다', async () => {
  let turn = 0
  const { recorder, failed, parts, sink } = made(async () => { turn += 1; if (turn === 3) throw new Error('공간 부족') })
  const song = heard([{ from: 0, until: seconds(CHUNK * 8), position: 0, semitones: 0, vocals: false }, { from: seconds(CHUNK * 8), until: Infinity, position: 50, semitones: 1, vocals: false }])
  for (let index = 0; index < 40; index += 1) recorder.add(chunk(index), 0, song)
  expect(recorder.empty).toBe(false)
  const recording = await recorder.finish()
  const written = parts.reduce((sum, part) => sum + part.length / 3, 0)
  expect(failed).not.toHaveBeenCalled(); expect(sink.append).toHaveBeenCalledTimes(3)
  expect(recording).toMatchObject({ id: 'id', cut: true }); expect(written).toBe(CHUNK * 12)
  expect(recording!.takes.map(({ frame, frames }) => [frame, frames])).toEqual([[0, CHUNK * 8], [CHUNK * 8, CHUNK * 4]])
})

it('쓰기가 밀리면 30초 남짓에서 멈추고, 밀린 것까지는 남긴다', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  const { recorder, failed, parts } = made(() => held)
  const song = heard([{ from: 0, until: Infinity, position: 0, semitones: 0, vocals: false }])
  for (let index = 0; index < 120 * RATE / CHUNK; index += 1) recorder.add(chunk(index), 0, song)
  expect(failed).toHaveBeenCalledOnce()
  release()
  const recording = await recorder.finish()
  const written = parts.reduce((sum, part) => sum + part.length / 3, 0)
  expect(seconds(written)).toBeGreaterThan(28); expect(seconds(written)).toBeLessThanOrEqual(30)
  expect(recording!.cut).toBe(true); expect(recording!.takes.at(-1)!.frames).toBe(written)
})
