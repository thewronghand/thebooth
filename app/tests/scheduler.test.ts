import { getEventListeners } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { frameLoop, interval, nextFrame, timeout } from '@/lib/scheduler'

let hidden = false
let visibility: (() => void) | undefined
const frames = { requested: 0, next: 10_000, pending: new Map<number, ReturnType<typeof setTimeout>>() }
const abortListeners = (signal: AbortSignal) => getEventListeners(signal, 'abort').length

beforeEach(() => {
  vi.useFakeTimers(); hidden = false; visibility = undefined; frames.requested = 0; frames.next = 10_000; frames.pending.clear()
  vi.stubGlobal('window', {
    requestAnimationFrame: (fn: FrameRequestCallback) => {
      const id = frames.next++
      frames.requested += 1
      frames.pending.set(id, setTimeout(() => { frames.pending.delete(id); fn(0) }, 16))
      return id
    },
    cancelAnimationFrame: (id: number) => { clearTimeout(frames.pending.get(id)); frames.pending.delete(id) }
  })
  vi.stubGlobal('document', {
    get hidden() { return hidden },
    addEventListener: (type: string, listener: () => void) => { if (type === 'visibilitychange') visibility = listener },
    removeEventListener: (type: string, listener: () => void) => { if (type === 'visibilitychange' && visibility === listener) visibility = undefined }
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe.each([
  { name: 'timeout', start: (callback: () => void, signal?: AbortSignal) => timeout(callback, 16, signal) },
  { name: 'interval', start: (callback: () => void, signal?: AbortSignal) => interval(callback, 16, signal) },
  { name: 'nextFrame', start: (callback: () => void, signal?: AbortSignal) => nextFrame(callback, signal) },
  { name: 'frameLoop', start: (callback: () => void, signal?: AbortSignal) => frameLoop(callback, signal) }
])('$name 공통 계약', ({ start }) => {
  const expectNothingLeft = (signal: AbortSignal) => {
    expect(vi.getTimerCount()).toBe(0)
    expect(abortListeners(signal)).toBe(0)
    expect(visibility).toBeUndefined()
  }

  it('이미 abort된 signal이면 아무것도 예약하지 않고 리스너도 걸지 않으며, 돌려준 stop은 아무 일도 하지 않는다', () => {
    const controller = new AbortController()
    controller.abort()
    const callback = vi.fn()
    const stop = start(callback, controller.signal)
    expectNothingLeft(controller.signal)
    stop()
    vi.advanceTimersByTime(100)
    expect(callback).not.toHaveBeenCalled()
  })
  it('첫 호출 전에 signal을 abort하면 부르지 않고 예약·리스너를 남기지 않는다', () => {
    const controller = new AbortController()
    const callback = vi.fn()
    start(callback, controller.signal)
    vi.advanceTimersByTime(15)
    controller.abort()
    vi.advanceTimersByTime(100)
    expect(callback).not.toHaveBeenCalled()
    expectNothingLeft(controller.signal)
  })
  it('첫 호출 전에 돌려준 stop으로 멈추면 부르지 않고 예약·리스너를 남기지 않는다', () => {
    const controller = new AbortController()
    const callback = vi.fn()
    const stop = start(callback, controller.signal)
    vi.advanceTimersByTime(15)
    stop()
    vi.advanceTimersByTime(100)
    expect(callback).not.toHaveBeenCalled()
    expectNothingLeft(controller.signal)
  })
  it('콜백 안에서 signal을 abort하면 다시 부르지 않고 예약·리스너를 남기지 않는다', () => {
    const controller = new AbortController()
    const callback = vi.fn(() => controller.abort())
    start(callback, controller.signal)
    vi.advanceTimersByTime(100)
    expect(callback).toHaveBeenCalledOnce()
    expectNothingLeft(controller.signal)
  })
  it('콜백 안에서 돌려준 stop으로 멈추면 다시 부르지 않고 예약·리스너를 남기지 않는다', () => {
    const controller = new AbortController()
    let stop = () => {}
    const callback = vi.fn(() => stop())
    stop = start(callback, controller.signal)
    vi.advanceTimersByTime(100)
    expect(callback).toHaveBeenCalledOnce()
    expectNothingLeft(controller.signal)
  })
  it('signal 없이 시작해도 돌려준 stop으로 멈춘다', () => {
    const callback = vi.fn()
    const stop = start(callback)
    vi.advanceTimersByTime(15)
    stop()
    vi.advanceTimersByTime(100)
    expect(callback).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    expect(visibility).toBeUndefined()
  })
})

describe('timeout', () => {
  it('지연 뒤 한 번 부르고, 부른 뒤에는 signal에서 abort 리스너를 뗀다', () => {
    const controller = new AbortController()
    const callback = vi.fn()
    timeout(callback, 100, controller.signal)
    vi.advanceTimersByTime(99)
    expect(callback).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(callback).toHaveBeenCalledOnce()
    expect(abortListeners(controller.signal)).toBe(0)
  })
})

describe('interval', () => {
  it('주기마다 부르고 signal abort나 돌려준 함수로 멈춘다', () => {
    const controller = new AbortController()
    const bySignal = vi.fn()
    const byStop = vi.fn()
    interval(bySignal, 100, controller.signal)
    const stop = interval(byStop, 100)
    vi.advanceTimersByTime(250)
    controller.abort(); stop()
    vi.advanceTimersByTime(500)
    expect(bySignal).toHaveBeenCalledTimes(2)
    expect(byStop).toHaveBeenCalledTimes(2)
  })
})

describe('nextFrame', () => {
  it('다음 프레임에 한 번 부르고, 부른 뒤에는 signal에서 abort 리스너를 뗀다', () => {
    const controller = new AbortController()
    const callback = vi.fn()
    nextFrame(callback, controller.signal)
    expect(frames.requested).toBe(1)
    vi.advanceTimersByTime(15)
    expect(callback).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(callback).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(100)
    expect(callback).toHaveBeenCalledOnce()
    expect(frames.requested).toBe(1)
    expect(abortListeners(controller.signal)).toBe(0)
  })
})

describe('frameLoop', () => {
  it('보이는 동안 프레임마다 부르고, 숨으면 멈췄다가 다시 보이면 이어 가며, abort하면 멈추고 리스너를 뗀다', () => {
    const controller = new AbortController()
    const tick = vi.fn()
    frameLoop(tick, controller.signal)
    vi.advanceTimersByTime(48)
    expect(tick).toHaveBeenCalledTimes(3)
    hidden = true; visibility?.()
    vi.advanceTimersByTime(100)
    expect(tick).toHaveBeenCalledTimes(3)
    hidden = false; visibility?.()
    vi.advanceTimersByTime(32)
    expect(tick).toHaveBeenCalledTimes(5)
    controller.abort()
    vi.advanceTimersByTime(100)
    expect(tick).toHaveBeenCalledTimes(5)
    expect(visibility).toBeUndefined()
  })
  it('숨은 채 시작하면 프레임을 요청하지 않고, 보이게 되면 프레임마다 이어 부른다', () => {
    const controller = new AbortController()
    hidden = true
    const tick = vi.fn()
    frameLoop(tick, controller.signal)
    vi.advanceTimersByTime(100)
    expect(tick).not.toHaveBeenCalled()
    expect(frames.requested).toBe(0)
    hidden = false; visibility?.()
    vi.advanceTimersByTime(48)
    expect(tick).toHaveBeenCalledTimes(3)
    controller.abort()
  })
  it('보이는 채 시작해 프레임 중에 숨으면 그 프레임까지 부른 뒤 다음을 요청하지 않는다', () => {
    const controller = new AbortController()
    let calls = 0
    const tick = vi.fn(() => { calls += 1; if (calls === 2) hidden = true })
    frameLoop(tick, controller.signal)
    vi.advanceTimersByTime(100)
    expect(tick).toHaveBeenCalledTimes(2)
    expect(frames.requested).toBe(2)
    hidden = false; visibility?.()
    vi.advanceTimersByTime(32)
    expect(tick).toHaveBeenCalledTimes(4)
    controller.abort()
  })
})
