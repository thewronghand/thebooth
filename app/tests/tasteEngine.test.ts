import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TasteEngine } from '@/features/editor/tasteEngine'

class Param {
  events: Array<{ time: number; value: number }> = []
  constructor(private readonly clock: { currentTime: number }) {}
  valueAt(time: number): number { return this.events.filter((event) => event.time <= time).sort((a, b) => a.time - b.time).at(-1)?.value ?? 1 }
  get value(): number { return this.valueAt(this.clock.currentTime) }
  set value(next: number) { this.events.push({ time: this.clock.currentTime, value: next }) }
  setValueAtTime = vi.fn((value: number, time: number) => { this.events.push({ time, value }) })
  cancelScheduledValues = vi.fn((time: number) => { this.events = this.events.filter((event) => event.time < time) })
}
class Gain { gain: Param; connect = vi.fn(); disconnect = vi.fn(); constructor(clock: { currentTime: number }) { this.gain = new Param(clock) } }
class Source {
  buffer: { duration: number } | null = null; loop = false; loopStart = 0; loopEnd = 0
  onended: (() => void) | null = null
  connect = vi.fn(); disconnect = vi.fn(); stop = vi.fn(); start = vi.fn()
}
class Context {
  static all: Context[] = []
  static hold = false
  static waiting: Array<() => void> = []
  currentTime = 0; destination = {}; sources: Source[] = []; gains: Gain[] = []; closed = false
  constructor() { Context.all.push(this) }
  createGain() { const node = new Gain(this); this.gains.push(node); return node }
  createBufferSource() { const source = new Source(); this.sources.push(source); return source }
  async decodeAudioData() { return { duration: 20 } as unknown as AudioBuffer }
  async resume() { if (Context.hold) await new Promise<void>((done) => Context.waiting.push(done)) }
  async close() { this.closed = true }
}
const data = (gain: number) => async () => ({ data: new ArrayBuffer(1), gain })
let engine: TasteEngine
beforeEach(() => { Context.all = []; Context.hold = false; Context.waiting = []; vi.stubGlobal('AudioContext', Context); engine = new TasteEngine() })
afterEach(() => { vi.unstubAllGlobals() })

it('반복 중 위치는 한 바퀴마다 0부터이고, 한 바퀴 돈 뒤 반복을 끄면 위치가 끝으로 튀지 않는다', async () => {
  await engine.load('a', data(1))
  await engine.start('a', 0, true, 1)
  const context = Context.all[0]
  context.currentTime = 25.02
  expect(engine.position).toBeCloseTo(5)
  engine.setLoop(false)
  expect(engine.position).toBeCloseTo(5)
  expect(context.sources.at(-1)!.loop).toBe(false)
  context.currentTime = 26.02
  expect(engine.position).toBeCloseTo(6)
  expect(context.sources).toHaveLength(1)
})

it('옛 소스의 onended는 끝으로 치지 않는다(세대 검사)', async () => {
  await engine.load('a', data(1)); await engine.load('b', data(1))
  const ended = vi.fn(); engine.onEnd = ended
  await engine.start('a', 0, false, 1)
  const old = Context.all[0].sources[0]
  const handler = old.onended
  await engine.start('b', 3, false, 1)
  handler?.()
  expect(ended).not.toHaveBeenCalled()
  expect(engine.playing).toBe(true)
  Context.all[0].sources.at(-1)!.onended?.()
  expect(ended).toHaveBeenCalledOnce()
  expect(engine.playing).toBe(false)
})

it('release는 재생 중인 버퍼를 남기고, close는 버퍼를 비우고 컨텍스트를 닫는다', async () => {
  await engine.load('a', data(1)); await engine.load('b', data(1))
  await engine.start('a', 0, false, 1)
  engine.release([])
  expect(engine.has('a')).toBe(true); expect(engine.has('b')).toBe(false)
  engine.stop(); engine.release([])
  expect(engine.has('a')).toBe(false)
  await engine.load('c', data(1))
  await engine.close()
  expect(engine.has('c')).toBe(false)
  expect(Context.all[0].closed).toBe(true)
})

it('감쇠는 새 소스 시작 전에 확정되어 시작 시각의 master×node ≤ 1', async () => {
  await engine.load('loud', data(3))
  Context.all[0].currentTime = 2
  await engine.start('loud', 0, false, 1 / 3)
  const context = Context.all[0]
  const master = context.gains[0]; const node = context.gains.at(-1)!
  const startAt = context.sources[0].start.mock.calls[0][0] as number
  expect(master.gain.cancelScheduledValues).toHaveBeenCalledWith(2)
  expect(master.gain.valueAt(startAt) * node.gain.valueAt(startAt)).toBeLessThanOrEqual(1 + 1e-9)
})

it('resume을 기다리는 중 stop이 오면 시작하지 않는다', async () => {
  await engine.load('a', data(1))
  Context.hold = true
  const started = engine.start('a', 0, false, 1)
  engine.stop()
  for (const done of Context.waiting.splice(0)) done()
  await started
  expect(Context.all[0].sources).toHaveLength(0)
  expect(engine.playing).toBe(false)
})

it('resume을 기다리는 중 켠 반복이 새 소스에 적용된다', async () => {
  await engine.load('a', data(1)); await engine.load('b', data(1))
  await engine.start('a', 0, false, 1)
  Context.hold = true
  const started = engine.start('b', 3, false, 1)
  engine.setLoop(true)
  for (const done of Context.waiting.splice(0)) done()
  await started
  expect(Context.all[0].sources.at(-1)!.loop).toBe(true)
})

it('resume을 기다리는 동안 위치는 예약된 시작 위치다', async () => {
  await engine.load('a', data(1)); await engine.load('b', data(1))
  await engine.start('a', 0, false, 1)
  const context = Context.all[0]
  context.currentTime = 1.02
  Context.hold = true
  const started = engine.start('b', 7, false, 1)
  context.currentTime = 1.5
  expect(engine.position).toBe(7)
  for (const done of Context.waiting.splice(0)) done()
  await started
  expect(engine.position).toBe(7)
  context.currentTime = 2.52
  expect(engine.position).toBeCloseTo(8)
})

it('resume이 실패하면 start가 거부되고 예약 위치가 남지 않는다', async () => {
  await engine.load('a', data(1))
  const context = Context.all[0]
  context.resume = async () => { throw new Error('장치 없음') }
  await expect(engine.start('a', 4, false, 1)).rejects.toThrow('장치 없음')
  expect(engine.playing).toBe(false)
  expect(engine.position).toBe(0)
})
