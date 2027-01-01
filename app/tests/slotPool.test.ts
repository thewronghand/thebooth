import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PickedSlot } from '@/features/editor/slotNames'
import type { SlotAnswer, SlotLook, SlotMessage, SlotPaint, SlotScene, SlotWorkerHandle } from '@/features/editor/live/slotMessages'
import { SlotPool } from '@/features/editor/live/slotPool'
import { FakeBitmap, SlotOffice } from './fixtures/slotWorkers'

class ManualWorker implements SlotWorkerHandle {
  onmessage: SlotWorkerHandle['onmessage'] = null
  onerror: SlotWorkerHandle['onerror'] = null
  terminated = false
  posted: SlotMessage[] = []
  postMessage(message: SlotMessage): void { this.posted.push(message) }
  terminate(): void { this.terminated = true }
  get version(): number { return this.posted.reduce((last, message) => message.type === 'paint' ? last : message.version, 0) }
  get paints(): SlotPaint[] { return this.posted.flatMap((message) => message.type === 'paint' ? [message.paint] : []) }
  picture(version = this.version, [x, y] = [3, 4], scale = 1): FakeBitmap {
    const image = new FakeBitmap(10, 20)
    this.send({ type: 'picture', version, picture: { image, x, y, scale } })
    return image
  }
  fail(version = this.version): void { this.send({ type: 'failed', version, reason: '못 그림' }) }
  die(): void { this.onerror?.(new Event('error') as ErrorEvent) }
  private send(data: SlotAnswer): void { this.onmessage?.({ data } as MessageEvent<SlotAnswer>) }
}

const LOOK: SlotLook = { opacity: 60, style: 'smooth' }
const scene = (key = 'a', slot: PickedSlot = 'square'): SlotScene => ({ key, slot, views: { square: 'radar', wide: 'off' }, semitones: 0, style: 'smooth', data: { notes: [], levels: [], level_rate: 1, shade: [], boxes: { square: [0, 0, 1, 1], wide: [0, 0, 1, 1] } } })
let clock: SlotOffice
let workers: ManualWorker[]
let pool: SlotPool
let composed: unknown[][]
let keys: Partial<Record<PickedSlot, string>>
const redraw = vi.fn<() => void>()
const target = { drawImage: (...args: unknown[]) => { composed.push(args) } } as unknown as Pick<CanvasRenderingContext2D, 'drawImage'>

beforeEach(() => {
  clock = new SlotOffice(); workers = []; composed = []; keys = {}; redraw.mockReset()
  vi.stubGlobal('window', clock.window)
  pool = new SlotPool(() => { const worker = new ManualWorker(); workers.push(worker); return worker })
  pool.open(redraw)
})
afterEach(() => { vi.unstubAllGlobals() })

function show(...scenes: SlotScene[]): void { for (const { slot, key } of scenes) keys[slot] = key; pool.show({ scenes, look: LOOK, fonts: null }) }
function draw(moment: number, { scale = 1, seconds = 0, slots = ['square'] as PickedSlot[] } = {}): void { composed = []; pool.draw(target, { slots: slots.map((slot) => ({ slot, key: keys[slot] ?? 'a' })), moment, scale, seconds: () => seconds }) }
const moments = () => workers[0].paints.map(({ moment }) => moment)

it('칸마다 하나씩만 요청하고, 그리는 동안 온 요청은 마지막 것만 이어서 보낸다', () => {
  show(scene())
  for (const moment of [0, 1, 2, 3]) draw(moment)
  expect(moments()).toEqual([0])
  workers[0].picture()
  expect(moments()).toEqual([0, 3])
  workers[0].picture()
  expect(moments()).toEqual([0, 3])
})

it('시각·배율·배경 시각·자료·모양이 모두 같으면 다시 보내지 않고, 하나라도 다르면 보낸다', () => {
  const first = scene()
  show(first)
  const paints = (...args: Parameters<typeof draw>) => { draw(...args); const sent = workers[0].paints.length; workers[0].picture(); return sent }
  expect([paints(1), paints(1), paints(2), paints(2, { scale: 2 }), paints(2, { scale: 2, seconds: 1 }), paints(2, { scale: 2, seconds: 1 })]).toEqual([1, 1, 2, 3, 4, 4])
  pool.show({ scenes: [first], look: { ...LOOK, opacity: 70 }, fonts: null })
  expect(paints(2, { scale: 2, seconds: 1 })).toBe(5)
  show(scene())
  expect(paints(2, { scale: 2, seconds: 1 })).toBe(6)
})

it('그리는 중인 시각으로 되돌아오면 그 사이 밀린 요청을 버린다', () => {
  show(scene())
  draw(0); draw(1); draw(0)
  workers[0].picture()
  expect(moments()).toEqual([0])
})

it('그리는 동안 감춘 칸의 밀린 요청은 보내지 않는다', () => {
  show(scene())
  draw(0); draw(1); draw(1, { slots: [] })
  workers[0].picture()
  expect(moments()).toEqual([0])
  expect(composed).toEqual([])
})

it('그림을 정수 자리에 크기 조절 없이 옮기고, 배율이 바뀌면 새 그림이 올 때까지 늘려 둔다', () => {
  show(scene())
  draw(0)
  expect(composed).toEqual([])
  const image = workers[0].picture()
  draw(0)
  expect(composed).toEqual([[image, 3, 4]])
  draw(0, { scale: 2 })
  expect(composed).toEqual([[image, 6, 8, 20, 40]])
})

it('도착한 그림 여러 장은 다음 화면에서 한 번만 합치고, 그 전에 그리면 예약을 취소한다', () => {
  show(scene(), scene('b', 'wide'))
  const slots: PickedSlot[] = ['square', 'wide']
  draw(0, { slots })
  for (const worker of workers) worker.picture()
  expect(clock.waitingFrames).toBe(1)
  clock.frame()
  expect(redraw).toHaveBeenCalledTimes(1)
  draw(1, { slots }); workers[0].picture()
  draw(1, { slots })
  expect(clock.waitingFrames).toBe(0)
})

it('같은 칸이면 새 그림이 올 때까지 앞 그림을 두고, 늦게 온 옛 그림도 쓴다', () => {
  show(scene()); draw(0)
  const first = workers[0].picture()
  draw(1)
  const old = workers[0].version
  show(scene())
  draw(1)
  expect(composed).toEqual([[first, 3, 4]])
  const late = workers[0].picture(old)
  expect(first.closed).toBe(true)
  draw(1)
  expect(composed).toEqual([[late, 3, 4]])
  expect(late.closed).toBe(false)
})

it('칸이 달라지면 앞 그림과 늦게 온 옛 그림을 닫아 버리고, 새 그림이 와야 준비된 것으로 친다', () => {
  show(scene()); draw(0)
  const first = workers[0].picture()
  expect(JSON.parse(pool.readyKeys())).toEqual({ square: 'a' })
  draw(1)
  const old = workers[0].version
  show(scene('b'))
  expect(first.closed).toBe(true)
  expect(JSON.parse(pool.readyKeys())).toEqual({})
  const late = workers[0].picture(old)
  expect(late.closed).toBe(true)
  draw(1)
  expect(composed).toEqual([])
  workers[0].picture()
  expect(JSON.parse(pool.readyKeys())).toEqual({ square: 'b' })
  expect(workers).toHaveLength(1)
})

it('자료가 없어지면 그림만 버리고 Worker는 다시 쓴다', () => {
  show(scene()); draw(0)
  const first = workers[0].picture()
  draw(1); pool.show(null)
  expect([first.closed, workers[0].picture(1).closed, workers[0].terminated]).toEqual([true, true, false])
  show(scene('b')); draw(1)
  expect(workers).toHaveLength(1)
  expect(moments()).toEqual([0, 1, 1])
})

it('칸을 끄거나 닫으면 그 Worker를 멈추고 그림을 닫으며 예약도 취소한다', () => {
  const kept = scene('b', 'wide')
  show(scene(), kept)
  draw(0, { slots: ['square', 'wide'] })
  const images = workers.map((worker) => worker.picture())
  show(kept)
  expect(workers.map(({ terminated }) => terminated)).toEqual([true, false])
  pool.close()
  expect(workers.map(({ terminated }) => terminated)).toEqual([true, true])
  expect(images.map(({ closed }) => closed)).toEqual([true, true])
  expect(clock.waitingFrames).toBe(0)
})

it('그리기에 실패하면 다른 칸을 합친 뒤 던지고, 같은 자리는 다시 요청하지 않으며, 다음 그림이 성공하면 사라진다', () => {
  show(scene(), scene('b', 'wide'))
  const slots: PickedSlot[] = ['square', 'wide']
  draw(0, { slots })
  workers[0].fail(); workers[1].picture()
  expect(() => { draw(0, { slots }) }).toThrow('못 그림')
  expect(composed).toHaveLength(1)
  expect(moments()).toEqual([0])
  expect(() => { draw(1, { slots }) }).toThrow('못 그림')
  workers[0].picture()
  expect(() => { draw(1, { slots }) }).not.toThrow()
})

it('자료를 바꾸기 전에 시작한 실패는 알리지 않는다', () => {
  show(scene()); draw(0)
  const old = workers[0].version
  show(scene())
  workers[0].fail(old)
  expect(() => { draw(0) }).not.toThrow()
})

it('Worker가 죽으면 실패로 두고, 모양만 바꿔서는 살리지 않으며, 다음 자료에서 새로 만들어 그린다', () => {
  const first = scene()
  show(first); draw(0)
  workers[0].die()
  expect(workers[0].terminated).toBe(true)
  expect(clock.waitingFrames).toBe(1)
  expect(() => { draw(0) }).toThrow()
  pool.show({ scenes: [first], look: { ...LOOK }, fonts: null })
  expect(() => { draw(1) }).toThrow()
  expect(workers).toHaveLength(1)
  show(scene())
  expect(() => { draw(1) }).toThrow()
  expect(workers[1].posted.map(({ type }) => type)).toEqual(['scene', 'look', 'paint'])
  workers[1].picture()
  expect(() => { draw(1) }).not.toThrow()
})

it('글꼴은 Worker마다 자료보다 먼저 한 번만 보낸다', () => {
  const fonts = [{ weight: '400', bytes: new Uint8Array(1) }]
  pool.show({ scenes: [scene()], look: LOOK, fonts })
  pool.show({ scenes: [scene()], look: LOOK, fonts })
  expect(workers[0].posted.map(({ type }) => type)).toEqual(['fonts', 'scene', 'look', 'scene'])
})

it('새 장면으로 그리기가 자료를 넘기기보다 먼저 불려도 앞 장면의 그림을 그리지 않는다', () => {
  show(scene('a')); draw(0); workers[0].picture()
  draw(0)
  expect(composed).toHaveLength(1)
  keys.square = 'b'
  draw(1)
  expect(composed).toHaveLength(0)
  expect(moments()).toEqual([0])
  show(scene('b')); draw(1)
  expect(moments()).toEqual([0, 1])
  workers[0].picture(); draw(1)
  expect(composed).toHaveLength(1)
})
