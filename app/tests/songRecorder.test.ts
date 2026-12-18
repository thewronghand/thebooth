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

const TAIL = 2
function tailed(append: RecordingSink['append'] = async () => {}) {
  const parts: Int16Array[] = []
  const failed = vi.fn()
  const sink = { start: async () => 'id', append: async (id: string, part: Uint8Array<ArrayBuffer>) => { await append(id, part); parts.push(new Int16Array(part.buffer)) }, discard: vi.fn(async () => {}) }
  const at = (frame: number) => {
    for (const part of parts) { if (frame < part.length / 3) return part[frame * 3]; frame -= part.length / 3 }
    return undefined
  }
  return { recorder: new SongRecorder(sink, failed, { tailSeconds: TAIL }), sink, failed, at, length: () => parts.reduce((sum, part) => sum + part.length / 3, 0) }
}
const played = (from: number, until: number, position: number): HeardSpan => ({ from: seconds(from * CHUNK), until: seconds(until * CHUNK), position, semitones: 0, vocals: false })

it('멈춘 뒤에도 가장 긴 지연만큼은 소리만 이어 쓰고, 그 뒤에는 쓰지 않는다', async () => {
  const { recorder, at, length } = tailed()
  const song = heard([played(1, 6, 0)])
  for (let index = 1; index < 60; index += 1) recorder.add(chunk(index), 0, song)
  const recording = (await recorder.finish())!
  expect(recording.takes).toEqual([expect.objectContaining({ frame: 0, frames: CHUNK * 5 })])
  expect(recording.frames).toBe(length())
  expect(seconds(recording.frames - CHUNK * 5)).toBeGreaterThanOrEqual(TAIL); expect(seconds(recording.frames - CHUNK * 5)).toBeLessThan(TAIL + 0.2)
  expect(at(CHUNK * 5)).toBe(6)
})
it.each([['꼬리를 쓰는 중에', 9], ['꼬리를 다 쓴 뒤에', 40]])('%s 다시 재생해도 구간의 자리와 그 뒤 소리가 맞는다', async (_name, again) => {
  const { recorder, at, length } = tailed()
  const song = heard([played(1, 6, 0), played(again, again + 20, 30)])
  for (let index = 1; index < again + 20; index += 1) recorder.add(chunk(index), 0, song)
  const { takes, frames } = (await recorder.finish())!
  expect(takes.map(({ position }) => Math.round(position))).toEqual([0, 30])
  expect(frames).toBe(length())
  expect(at(takes[1].frame)).toBe(again); expect(at(takes[1].frame - 1)).not.toBe(again)
  for (const late of again === 9 ? [0, 2, 5] : [0, 2, 9]) expect(at(takes[0].frame + takes[0].frames + late * CHUNK)).toBe(6 + late)
})
it('멈추지 않고 자리를 옮기면 앞 구간 뒤에는 실제로 이어 들린 소리가 온다', async () => {
  const { recorder, at } = tailed()
  const song = heard([played(1, 6, 0), played(6.5, 30, 30)])
  for (let index = 1; index < 30; index += 1) recorder.add(chunk(index), 0, song)
  const { takes } = (await recorder.finish())!
  expect(takes[1].frame).toBe(CHUNK * 5.5); expect(at(takes[0].frames + CHUNK)).toBe(7)
})
it('마이크를 껐다 켜 소리가 빠진 동안은 빈 소리로 채워, 앞 구간 뒤에 다른 때의 소리가 붙지 않는다', async () => {
  const { recorder, at, length } = tailed()
  const song = heard([played(1, 60, 0)])
  for (const index of [1, 2, 3, 6, 7, 40, 41]) recorder.add(chunk(index), 0, song)
  const { takes, frames } = (await recorder.finish())!
  expect(takes.map(({ frame }) => frame)).toEqual([0, CHUNK * 5, CHUNK * 7 + TAIL * RATE])
  expect([3, 4, 5, 7].map((index) => at(CHUNK * index))).toEqual([0, 0, 6, 0])
  expect(at(takes[2].frame)).toBe(40); expect(frames).toBe(length())
})
it('꼬리를 쓰다 실패하면 길이는 실제로 쓴 데까지고, 버린 뒤에는 더 쓰지 않는다', async () => {
  let turn = 0
  const broken = tailed(async () => { turn += 1; if (turn === 2) throw new Error('공간 부족') })
  const song = heard([played(1, 6, 0)])
  for (let index = 1; index < 20; index += 1) broken.recorder.add(chunk(index), 0, song)
  expect(await broken.recorder.finish()).toMatchObject({ cut: true, frames: broken.length(), takes: [{ frame: 0, frames: CHUNK * 5 }] })
  const dropped = tailed()
  for (let index = 1; index < 8; index += 1) dropped.recorder.add(chunk(index), 0, song)
  await dropped.recorder.discard()
  const before = dropped.length()
  for (let index = 8; index < 20; index += 1) dropped.recorder.add(chunk(index), 0, song)
  expect(dropped.length()).toBe(before); expect(dropped.sink.discard).toHaveBeenCalledWith('id')
})
it('빈 소리를 채우다 쓰기가 밀려 멈추면 그 뒤 소리를 붙이지 않는다', async () => {
  let release!: () => void
  const { recorder, failed, at, length } = tailed(() => new Promise<void>((resolve) => { release = resolve }))
  const song = heard([played(0, 1000, 0)])
  let index = 0
  while (seconds(index * CHUNK) < 29.5) recorder.add(chunk(index++), 0, song)
  recorder.add(chunk(index + 20, 9999), 0, song)
  expect(failed).toHaveBeenCalledOnce()
  const pump = setInterval(() => release(), 0)
  await new Promise((resolve) => { setTimeout(resolve, 200) })
  const recording = (await recorder.finish())!
  clearInterval(pump)
  expect(recording.frames).toBe(length()); expect(at(recording.frames - 1)).toBeLessThan(index)
})
it('소리 나는 기기나 맞춘 시간차가 바뀌면 다시 재생한 곳부터 다른 묶음으로 나누고, 늦게 온 앞 소리는 앞 묶음에 남긴다', async () => {
  const { recorder } = tailed()
  const song = heard([played(1, 6, 0), played(12, 20, seconds(CHUNK * 5))])
  for (let index = 1; index < 20; index += 1) recorder.add(chunk(index), 0, song, index < 5 ? '스피커' : '이어폰')
  expect((await recorder.finish())!.takes.map(({ frames, route }) => [frames / CHUNK, route])).toEqual([[5, '스피커'], [8, '이어폰']])
})
