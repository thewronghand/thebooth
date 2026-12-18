import { beforeEach, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({ watchOutputDelay: vi.fn(async () => {}), speakerDelay: vi.fn(), stopOutputDelay: vi.fn(async () => {}) }))
vi.mock('@/phone/native', () => ({ stage: native }))
vi.mock('@/lib/scheduler', () => ({ timeout: (callback: () => void, ms: number) => { const timer = setTimeout(callback, ms); return () => clearTimeout(timer) } }))
import { MissedOutput, missedOutput } from '@/phone/recording/missedOutput'

let stored: Map<string, string>
const MEMORY = 'thebooth.phone.output-delay.v1'
const settled = (missed: MissedOutput, outputLatency: number) => { for (let index = 1; index < 50; index += 1) missed.extra(outputLatency); return missed.extra(outputLatency) }
const flush = () => new Promise((resolve) => { setTimeout(resolve, 0) })
beforeEach(() => {
  vi.clearAllMocks(); native.watchOutputDelay.mockResolvedValue(undefined); native.speakerDelay.mockResolvedValue({ seconds: 0.05 }); stored = new Map()
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.stubGlobal('window', { localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) } } })
  return () => { vi.unstubAllGlobals() }
})

it('지금 경로가 폰 스피커보다 늦은 만큼만 보정하고, 모르거나 더 빠르면 보정하지 않는다', () => {
  expect(missedOutput({ route: 0.47, speaker: 0.03 })).toBeCloseTo(0.44, 9)
  expect(missedOutput({ route: 0.03, speaker: 0.03 })).toBe(0)
  expect(missedOutput({ route: 0.02, speaker: 0.03 })).toBe(0)
  expect(missedOutput({ route: 0.47 })).toBe(0)
  expect(missedOutput({ speaker: 0.03 })).toBe(0)
})

it('폰 스피커 기준값은 모를 때만 따로 재고, 폰 스피커로 나갈 때 잰 값으로 갱신한다', async () => {
  const first = new MissedOutput()
  first.follow('Buds'); await flush()
  expect(native.speakerDelay).toHaveBeenCalledOnce()
  first.follow(''); first.heard({ seconds: 0.08, speaker: true }); first.heard({ seconds: 0.08, speaker: true })
  const next = new MissedOutput()
  next.follow('Buds'); await flush()
  expect(native.speakerDelay).toHaveBeenCalledOnce()
  next.heard({ seconds: 0.5 })
  expect(settled(next, 0.2)).toBeCloseTo(0.42, 9)
})

it('기기마다 마지막 보정을 기억해 새로 잴 때까지 쓰고, 기준값을 모르면 보정하지 않는다', async () => {
  native.speakerDelay.mockResolvedValue({})
  const unknown = new MissedOutput()
  unknown.follow('Buds'); await flush()
  unknown.heard({ seconds: 0.5 })
  expect(settled(unknown, 0.2)).toBe(0)
  native.speakerDelay.mockResolvedValue({ seconds: 0.05 })
  const first = new MissedOutput()
  first.follow('Buds'); await flush()
  expect(settled(first, 0.2)).toBe(0)
  first.heard({ seconds: 0.5 })
  const next = new MissedOutput()
  next.follow('Buds')
  expect(settled(next, 0.2)).toBeCloseTo(0.45, 9)
})

it('화면을 떠나면 재기를 멈추고 늦게 온 값은 쓰지 않으며, 다시 오면 같은 기기라도 다시 잰다', async () => {
  const missed = new MissedOutput()
  missed.follow('Buds'); await flush()
  missed.stop()
  expect(native.stopOutputDelay).toHaveBeenCalledOnce()
  missed.heard({ seconds: 0.5 })
  expect(settled(missed, 0.2)).toBe(0)
  missed.follow('Buds')
  expect(native.watchOutputDelay).toHaveBeenCalledTimes(2)
})

it('재기를 시작하지 못하면 같은 기기라도 다음에 다시 시작한다', async () => {
  native.watchOutputDelay.mockRejectedValueOnce(new Error('없음'))
  const missed = new MissedOutput()
  missed.follow('Buds'); await flush()
  missed.follow('Buds')
  expect(native.watchOutputDelay).toHaveBeenCalledTimes(2)
})

it('기기가 바뀔 때만 계속 재기를 다시 시작하고, 노래 중에 벌어지는 지연을 따라간다', async () => {
  const missed = new MissedOutput()
  missed.follow('Buds'); missed.follow('Buds'); await flush()
  expect(native.watchOutputDelay).toHaveBeenCalledTimes(1)
  missed.heard({ seconds: 0.5 })
  expect(settled(missed, 0.2)).toBeCloseTo(0.45, 9)
  expect(console.info).toHaveBeenLastCalledWith('[recording] 네이티브 출력 지연 지금 경로 0.500초, 폰 스피커 0.050초, 차이 0.450초')
  missed.heard({ seconds: 0.51 })
  expect(settled(missed, 0.2)).toBeCloseTo(0.46, 9)
  expect(console.info).toHaveBeenCalledTimes(1)
  missed.heard({ seconds: 0.58 })
  expect(settled(missed, 0.2)).toBeCloseTo(0.53, 9)
  expect(console.info).toHaveBeenCalledTimes(2)
  missed.follow('')
  expect(native.watchOutputDelay).toHaveBeenCalledTimes(2)
  expect(settled(missed, 0.2)).toBe(0)
  missed.heard({ seconds: 0.07 })
  expect(settled(missed, 0.2)).toBe(0)
  missed.heard({ seconds: 0.3 })
  expect(settled(missed, 0.2)).toBe(0)
})

it('웹뷰 outputLatency가 네이티브 지금 경로보다 작으면 블루투스를 빠뜨린 것으로 보고 차이를 더하고, 크거나 같으면 더하지 않는다', async () => {
  stored.set(MEMORY, JSON.stringify({ '': 0.079 }))
  const missed = new MissedOutput()
  missed.follow('Buds'); await flush()
  missed.heard({ seconds: 0.275 })
  expect(settled(missed, 0.2)).toBeCloseTo(0.196, 9)
  const counted = new MissedOutput()
  counted.follow('Buds'); await flush()
  counted.heard({ seconds: 0.275 })
  expect(settled(counted, 0.464)).toBe(0)
  const equal = new MissedOutput()
  equal.follow('Buds'); await flush()
  equal.heard({ seconds: 0.275 })
  expect(settled(equal, 0.275)).toBe(0)
  missed.heard({ seconds: 0.079 })
  expect(settled(missed, 0.05)).toBe(0)
})

it('폰 스피커로 부른 적이 없어도 기억해 둔 기준값과 차이로 버즈를 보정하고, 새로 재기 전에도 같은 비교를 쓴다', () => {
  stored.set(MEMORY, JSON.stringify({ '': 0.079, Buds: 0.196 }))
  const missed = new MissedOutput()
  missed.follow('Buds')
  expect(native.speakerDelay).not.toHaveBeenCalled()
  expect(settled(missed, 0.2)).toBeCloseTo(0.196, 9)
  const counted = new MissedOutput()
  counted.follow('Buds')
  expect(settled(counted, 0.464)).toBe(0)
})

it('측정 자료의 어느 날에도 실제로 늦은 만큼보다 많이 더하지 않는다', async () => {
  stored.set(MEMORY, JSON.stringify({ '': 0.079 }))
  const days = [{ outputLatency: 0.2, route: 0.275, late: 0.316 }, { outputLatency: 0.464, route: 0.265, late: 0.051 }, { outputLatency: 0.2, route: 0.266, late: 0.316 }]
  for (const { outputLatency, route, late } of days) {
    const missed = new MissedOutput()
    missed.follow('Buds'); await flush()
    missed.heard({ seconds: route })
    expect(settled(missed, outputLatency)).toBeLessThanOrEqual(late)
    if (outputLatency < route) expect(settled(missed, outputLatency)).toBeGreaterThan(0.5 * late)
    missed.stop()
  }
})

const memory = () => JSON.parse(stored.get(MEMORY) ?? '{}') as Record<string, number>

it('폰 스피커 기준값도 폰 스피커가 연달아 확인된 뒤에만 기억한다', () => {
  stored.set(MEMORY, JSON.stringify({ '': 0.08 }))
  const missed = new MissedOutput()
  missed.follow('')
  missed.heard({ seconds: 0.28, speaker: true })
  expect(memory()['']).toBe(0.08)
  missed.heard({ seconds: 0.06, speaker: true })
  expect(memory()['']).toBe(0.06)
})

it('기기별 보정은 값이 바뀔 때만 저장한다', async () => {
  const setItem = vi.fn((key: string, value: string) => { stored.set(key, value) })
  vi.stubGlobal('window', { localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem } })
  const missed = new MissedOutput()
  missed.follow('Buds'); await flush()
  setItem.mockClear()
  missed.heard({ seconds: 0.5 }); missed.heard({ seconds: 0.505 }); missed.heard({ seconds: 0.5 })
  expect(setItem).toHaveBeenCalledTimes(1)
  missed.heard({ seconds: 0.55 })
  expect(setItem).toHaveBeenCalledTimes(2)
})

it('화면이 숨으면 재기를 멈추고 그동안 온 값은 버리며, 다시 보이면 다시 잰다', async () => {
  const missed = new MissedOutput()
  missed.follow('Buds'); await flush()
  missed.pause(); missed.pause()
  expect(native.stopOutputDelay).toHaveBeenCalledOnce()
  missed.heard({ seconds: 0.5 })
  expect(settled(missed, 0.2)).toBe(0)
  missed.resume(); missed.resume()
  expect(native.watchOutputDelay).toHaveBeenCalledTimes(2)
  missed.heard({ seconds: 0.5 })
  expect(settled(missed, 0.2)).toBeCloseTo(0.45, 9)
})

it('계속 재기가 실패하면 잠시 뒤 다시 시작하고, 숨었거나 떠났으면 다시 시작하지 않는다', async () => {
  vi.useFakeTimers()
  try {
    const missed = new MissedOutput()
    missed.follow('Buds')
    missed.failed()
    vi.advanceTimersByTime(4999)
    expect(native.watchOutputDelay).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(native.watchOutputDelay).toHaveBeenCalledTimes(2)
    missed.failed(); missed.pause()
    vi.advanceTimersByTime(5000)
    missed.resume()
    expect(native.watchOutputDelay).toHaveBeenCalledTimes(3)
    missed.failed(); missed.stop()
    vi.advanceTimersByTime(5000)
    expect(native.watchOutputDelay).toHaveBeenCalledTimes(3)
    missed.follow('Buds'); missed.failed(); missed.follow('Speaker')
    vi.advanceTimersByTime(5000)
    expect(native.watchOutputDelay).toHaveBeenCalledTimes(5)
  } finally { vi.useRealTimers() }
})

it('숨은 동안 기기가 바뀌거나 기기를 알기 전에 숨어도 다시 보일 때까지 재지 않는다', async () => {
  native.speakerDelay.mockResolvedValue({})
  const missed = new MissedOutput()
  missed.pause()
  missed.follow('Buds'); missed.follow('Speaker'); await flush()
  expect(native.watchOutputDelay).not.toHaveBeenCalled()
  expect(native.speakerDelay).not.toHaveBeenCalled()
  missed.resume(); await flush()
  expect(native.watchOutputDelay).toHaveBeenCalledOnce()
  expect(native.speakerDelay).toHaveBeenCalledOnce()
})

it('숨어서 폰 스피커 기준값 재기가 끊기면 다시 보일 때 다시 잰다', async () => {
  native.speakerDelay.mockRejectedValueOnce(new Error('멈춤'))
  const missed = new MissedOutput()
  missed.follow('Buds'); missed.pause(); await flush()
  missed.resume(); await flush()
  expect(native.speakerDelay).toHaveBeenCalledTimes(2)
  missed.heard({ seconds: 0.5 })
  expect(settled(missed, 0.2)).toBeCloseTo(0.45, 9)
})

it('outputLatency가 경로 근처에서 흔들려도 판정은 걸러낸 값으로 여러 번 연달아 확인된 뒤에만 바뀐다', async () => {
  stored.set(MEMORY, JSON.stringify({ '': 0.079 }))
  const missed = new MissedOutput()
  missed.follow('Buds'); await flush()
  missed.heard({ seconds: 0.275 })
  const results = Array.from({ length: 100 }, (_, index) => missed.extra(index % 3 === 2 ? 0.29 : 0.26))
  expect(new Set(results.slice(0, 49))).toEqual(new Set([0]))
  expect(new Set(results.slice(49))).toEqual(new Set([0.196]))
  const changes = Array.from({ length: 100 }, () => missed.extra(0.464))
  expect(changes.slice(0, 60).every((value) => value === 0.196)).toBe(true)
  expect(changes.at(-1)).toBe(0)
  missed.follow('')
  missed.follow('Buds')
  expect(missed.extra(0.2)).toBe(0)
  missed.follow(''); missed.follow('Buds')
  expect(settled(missed, 0.2)).toBeCloseTo(0.196, 9)
})

it('예전에 저장한 폰 스피커일 때 웹뷰 값은 읽을 때 지운다', () => {
  stored.set(MEMORY, JSON.stringify({ '#chromium': 0.216, '': 0.079 }))
  new MissedOutput()
  expect(JSON.parse(stored.get(MEMORY)!)).toEqual({ '': 0.079 })
})

it('숨김과 복귀가 빨리 겹쳐 폰 스피커 기준값 재기가 끊겨도 다시 잰다', async () => {
  let reject: (reason: Error) => void = () => {}
  native.speakerDelay.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
  const missed = new MissedOutput()
  missed.follow('Buds'); missed.pause(); missed.resume()
  expect(native.speakerDelay).toHaveBeenCalledTimes(1)
  reject(new Error('멈춤')); await flush()
  expect(native.speakerDelay).toHaveBeenCalledTimes(2)
  native.speakerDelay.mockRejectedValue(new Error('실패'))
  stored.clear()
  const failing = new MissedOutput()
  failing.follow('Buds'); await flush(); await flush()
  expect(native.speakerDelay).toHaveBeenCalledTimes(3)
})

it('첫 판정도 걸러낸 값이 같은 쪽으로 연달아 확인될 때까지는 더하지 않는다', async () => {
  stored.set(MEMORY, JSON.stringify({ '': 0.079 }))
  const missed = new MissedOutput()
  missed.follow('Buds'); await flush()
  missed.heard({ seconds: 0.275 })
  const first = [...Array.from({ length: 10 }, () => missed.extra(0.464)), ...Array.from({ length: 40 }, () => missed.extra(0.2))]
  expect(new Set(first)).toEqual(new Set([0]))
  expect(settled(missed, 0.2)).toBeCloseTo(0.196, 9)
})
