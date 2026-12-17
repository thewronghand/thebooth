import { afterEach, beforeEach, expect, it, vi } from 'vitest'

type Change = { output: number; input?: number; semitones?: number; active?: boolean; rate?: number }
const stretches = vi.hoisted(() => [] as { schedule: ReturnType<typeof vi.fn>; addBuffers: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[])
vi.mock('signalsmith-stretch', () => ({
  default: async () => {
    const node = { schedule: vi.fn(async () => {}), addBuffers: vi.fn(async () => 0), latency: async () => 0.12, connect: (next: unknown) => next, disconnect: vi.fn() }
    stretches.push(node)
    return node
  }
}))
import { PracticeEngine, type PracticeOptions, type PracticeTuning } from '@/features/practice/engine/practiceEngine'

class FakeParam {
  value: number
  constructor(value: number) { this.value = value }
  cancelAndHoldAtTime = vi.fn()
  setValueAtTime = vi.fn()
  linearRampToValueAtTime = vi.fn((value: number) => { this.value = value })
}
class FakeNode { connect = vi.fn((next: unknown) => next); disconnect = vi.fn() }
class FakeGain extends FakeNode {
  static all: FakeGain[] = []
  gain: FakeParam
  constructor(_context: unknown, options: { gain: number }) { super(); this.gain = new FakeParam(options.gain); FakeGain.all.push(this) }
}
class FakeSource extends FakeNode {
  static all: FakeSource[] = []
  onended: (() => void) | null = null
  start = vi.fn()
  stop = vi.fn()
  buffer: AudioBuffer | undefined
  constructor(_context: unknown, options: { buffer?: AudioBuffer }) { super(); this.buffer = options.buffer; FakeSource.all.push(this) }
}
class FakeConstant extends FakeSource { static latest: FakeConstant; constructor(context: unknown, options: object) { super(context, options); FakeConstant.latest = this } }
class FakeBuffer {
  data: Float32Array[]
  length: number
  sampleRate: number
  numberOfChannels: number
  constructor(options: { length: number; numberOfChannels: number; sampleRate: number }) {
    this.length = options.length; this.sampleRate = options.sampleRate; this.numberOfChannels = options.numberOfChannels
    this.data = Array.from({ length: options.numberOfChannels }, () => new Float32Array(options.length))
  }
  get duration() { return this.length / this.sampleRate }
  getChannelData(channel: number) { return this.data[channel] }
  copyToChannel(source: Float32Array, channel: number) { this.data[channel].set(source) }
}
const RATE = 1000
const context = { sampleRate: RATE, currentTime: 10, outputLatency: 0.02, destination: {}, resume: vi.fn(async () => {}), close: vi.fn(async () => {}) }

function buffer(level: number): AudioBuffer {
  const made = new FakeBuffer({ length: 20 * RATE, numberOfChannels: 2, sampleRate: RATE })
  for (const channel of made.data) channel.fill(level)
  return made as unknown as AudioBuffer
}
async function engine(options: Partial<PracticeOptions> = {}, level = 0.2, notes: [number, number, number][] = [[1, 15, 69]], tuning: PracticeTuning = {}) {
  return PracticeEngine.create(context as unknown as AudioContext, { mr: { buffer: buffer(level), gain: 1 }, vocals: { buffer: buffer(level), gain: 2 }, notes, guideDb: -6 }, { semitones: 0, vocals: false, guide: false, ...options }, tuning)
}
const changes = (node = 0) => stretches[node].schedule.mock.calls.map((call) => call[0] as Change)
const last = (node = 0) => changes(node).at(-1)!
const guides = () => FakeSource.all.filter((source) => !(source instanceof FakeConstant))

beforeEach(() => {
  stretches.length = 0; FakeGain.all = []; FakeSource.all = []; context.currentTime = 10
  context.resume = vi.fn(async () => {}); context.close = vi.fn(async () => {})
  vi.stubGlobal('GainNode', FakeGain); vi.stubGlobal('AudioBufferSourceNode', FakeSource); vi.stubGlobal('ConstantSourceNode', FakeConstant); vi.stubGlobal('AudioBuffer', FakeBuffer)
})
afterEach(() => vi.unstubAllGlobals())

it('시각은 기기 출력 지연을 뺀, 실제로 들리는 소리를 따른다', async () => {
  const practice = await engine()
  await practice.play(4)
  const { output, input } = last()
  const heard = output + (4 - input!)
  context.currentTime = heard
  expect(practice.currentTime).toBe(4)
  context.currentTime = heard + 1.02
  expect(practice.currentTime).toBeCloseTo(5)
  expect(practice.pause()).toBeCloseTo(5)
  context.currentTime += 3
  expect(practice.currentTime).toBeCloseTo(5)
})

it('MR과 보컬에 늘 같은 예약을 보낸다', async () => {
  const practice = await engine()
  await practice.play(0); context.currentTime = 12; practice.setSemitones(4); practice.seek(8); practice.pause()
  expect(changes(0)).toEqual(changes(1))
  expect(last().active).toBe(false)
})

it('재생 중 키를 바꿔도 같은 시각을 이어 읽고 가이드도 같은 순간에 바꾼다', async () => {
  const practice = await engine({ guide: true })
  await practice.play(2)
  const before = last()
  context.currentTime = 13
  practice.setSemitones(3)
  const after = last()
  expect(after.semitones).toBe(3)
  expect(after.output).toBeGreaterThan(13)
  expect(after.input! - after.output).toBeCloseTo(before.input! - before.output)
  const [old, next] = guides()
  expect(old.stop.mock.calls[0][0]).toBeGreaterThanOrEqual(after.output)
  expect(next.start.mock.calls[0][0]).toBeCloseTo(after.output)
  expect(next.start.mock.calls[0][1]).toBeCloseTo(after.input!)
  expect(next.buffer).not.toBe(old.buffer)
})

it('소리가 나오기 전에 키를 바꾸면 시작 구간을 새 키로 다시 예약한다', async () => {
  const practice = await engine()
  await practice.play(6)
  practice.setSemitones(-2); practice.setSemitones(-3)
  expect(changes().map((change) => change.semitones)).toEqual([0, -2, -3])
  expect(changes().map((change) => change.input)).toEqual(Array(3).fill(changes()[0].input))
  expect(practice.currentTime).toBe(6)
})

it('빠르게 여러 번 바꾸면 마지막 값이 남고 ±12를 넘지 않는다', async () => {
  const practice = await engine()
  await practice.play(0); context.currentTime = 12
  for (const value of [1, 2, 3, 20]) practice.setSemitones(value)
  expect(practice.semitones).toBe(12); expect(last().semitones).toBe(12)
  practice.setSemitones(-40)
  expect(last().semitones).toBe(-12)
})

it('멈춘 동안 바꾼 키는 다음 재생에 쓴다', async () => {
  const practice = await engine()
  practice.seek(7); practice.setSemitones(5)
  expect(changes()).toEqual([])
  await practice.play(practice.currentTime)
  expect(last().semitones).toBe(5); expect(practice.currentTime).toBe(7)
})

it('재생을 기다리는 사이 멈추거나 닫으면 소리를 내지 않는다', async () => {
  let resume!: () => void
  context.resume = vi.fn(() => new Promise<void>((resolve) => { resume = resolve }))
  const practice = await engine()
  const started = practice.play(0)
  practice.pause(); resume(); await started
  expect(practice.playing).toBe(false); expect(changes()).toEqual([])
  const again = practice.play(0)
  await practice.close(); resume(); await again
  expect(practice.playing).toBe(false); expect(context.close).toHaveBeenCalledOnce()
})

it('끝까지 재생하면 한 번 알리고 다음 재생은 처음부터다', async () => {
  const practice = await engine()
  const ended = vi.fn()
  practice.onEnd = ended
  await practice.play(19)
  FakeConstant.latest.onended!()
  expect(ended).toHaveBeenCalledOnce(); expect(practice.playing).toBe(false); expect(practice.currentTime).toBe(20)
  await practice.play(practice.currentTime)
  expect(practice.currentTime).toBe(0)
})

it('끝 알림은 마지막 소리가 들릴 때까지 출력 지연만큼 기다린다', async () => {
  const practice = await engine()
  await practice.play(19)
  const { output, input } = last()
  expect(FakeConstant.latest.stop.mock.calls[0][0]).toBeCloseTo(output + (20 - input!) + context.outputLatency)
})

it('재생 중에 닫으면 소리가 줄어든 뒤 한 번만 닫고, 여러 번 닫아도 함께 기다린다', async () => {
  const practice = await engine()
  await practice.play(0); context.currentTime = 12
  const closing = [practice.close(), practice.close()]
  await Promise.resolve()
  expect(practice.playing).toBe(false); expect(context.close).not.toHaveBeenCalled(); expect(stretches[0].disconnect).not.toHaveBeenCalled()
  await Promise.all(closing)
  expect(context.close).toHaveBeenCalledOnce(); expect(stretches[0].disconnect).toHaveBeenCalledOnce()
})

it('탐색하면 앞선 끝 알림은 무시한다', async () => {
  const practice = await engine()
  const ended = vi.fn()
  practice.onEnd = ended
  await practice.play(19)
  const stale = FakeConstant.latest
  practice.seek(3)
  expect(stale.onended).toBeNull(); expect(stale.stop).toHaveBeenCalled(); expect(practice.currentTime).toBe(3)
})

it('원곡 보컬은 켤 때만 원래 크기로 들리고, 합친 소리와 변환 여유가 1을 넘는 만큼 전체를 낮춘다', async () => {
  const practice = await engine({}, 0.5, [])
  const [output, , vocals] = FakeGain.all
  expect(output.gain.value).toBeCloseTo(1 / (1.5 * 1.25))
  expect(vocals.gain.value).toBe(0)
  await engine({}, 0.5)
  expect(FakeGain.all[5].gain.value).toBeLessThan(output.gain.value)
  practice.setVocals(true); expect(vocals.gain.value).toBe(2)
  practice.setVocals(false); expect(vocals.gain.value).toBe(0)
})

it('보컬을 쉬게 하면 꺼진 동안 보컬은 변환하지 않고, 켜면 MR과 같은 곡 위치에서 이어 변환한다', async () => {
  const practice = await engine({}, 0.2, undefined, { restVocals: true })
  await practice.play(2)
  context.currentTime = 13
  practice.setSemitones(3); practice.seek(6)
  expect(changes(1)).toEqual([])
  const playing = last(0)
  context.currentTime = 15
  practice.setVocals(true)
  expect(last(1)).toMatchObject({ active: true, semitones: 3 })
  expect(last(1).input! - last(1).output).toBeCloseTo(playing.input! - playing.output)
  practice.setSemitones(-1)
  expect(last(1)).toEqual(last(0))
  practice.setVocals(false)
  expect(last(1).active).toBe(false); expect(last(0).active).toBe(true)
})

it('소리가 나오기 전에 보컬을 꺼도 예약된 보컬 변환을 거둔다', async () => {
  const practice = await engine({ vocals: true }, 0.2, undefined, { restVocals: true })
  await practice.play(0)
  expect(last(1)).toEqual(last(0))
  practice.setVocals(false)
  expect(last(1).active).toBe(false); expect(last(0).active).toBe(true)
})

it('지난 순간에 들리던 곡 위치와 키를, 키 변경·멈춤·탐색 뒤에도 알려 준다', async () => {
  const practice = await engine()
  await practice.play(4)
  const { output, input } = last()
  const start = output + (4 - input!)
  expect(practice.heardAt(start - 0.01)).toBeNull()
  context.currentTime = start + 2
  practice.setSemitones(3)
  const changed = last().output
  expect(practice.heardAt(changed - 0.01)).toMatchObject({ semitones: 0 })
  expect(practice.heardAt(changed + 0.5)!.position).toBeCloseTo(4 + changed + 0.5 - start)
  expect(practice.heardAt(changed + 0.5)).toMatchObject({ semitones: 3 })
  context.currentTime = start + 3
  practice.seek(10)
  expect(practice.heardAt(start + 2.9)!.position).toBeCloseTo(6.9)
  expect(practice.heardAt(start + 3)).toBeNull()
  context.currentTime = start + 5
  const stopped = practice.pause()
  expect(practice.heardAt(start + 4.9)!.position).toBeCloseTo(stopped - 0.08)
  expect(practice.heardAt(start + 5)).toBeNull()
  const spans = practice.heardBetween(start - 1, start + 9)
  expect(spans.map(({ semitones }) => semitones)).toEqual([0, 3, 3])
  expect(spans[0].from).toBeCloseTo(start); expect(spans[0].until).toBeCloseTo(changed)
  for (const span of spans) expect(span.position).toBeCloseTo(practice.heardAt(span.from + 1e-6)!.position, 4)
})

it('원곡 보컬을 켠 구간을 나눠 알려 준다', async () => {
  const practice = await engine()
  await practice.play(0)
  const { output, input } = last(), start = output - input!
  context.currentTime = start + 2; practice.setVocals(true)
  context.currentTime = start + 3; practice.setVocals(false)
  const spans = practice.heardBetween(start, start + 5)
  expect(spans.map(({ vocals }) => vocals)).toEqual([false, true, false])
  expect(spans.map(({ from }) => from - start)).toEqual([0, 2, 3].map((value) => expect.closeTo(value) as number))
  expect(spans.map(({ position }) => position)).toEqual([0, 2, 3].map((value) => expect.closeTo(value) as number))
})
