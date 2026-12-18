import { beforeEach, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({ watchOutputDelay: vi.fn(async () => {}), speakerDelay: vi.fn(), stopOutputDelay: vi.fn(async () => {}) }))
vi.mock('@/phone/native', () => ({ stage: native }))
import { MissedOutput, missedOutput } from '@/phone/recording/missedOutput'

let stored: Map<string, string>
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

it('기기가 바뀔 때만 계속 재기를 다시 시작하고, 노래 중에 벌어지는 지연을 따라간다', async () => {
  const missed = new MissedOutput()
  missed.follow('Buds'); missed.follow('Buds'); await flush()
  expect(native.watchOutputDelay).toHaveBeenCalledTimes(1)
  missed.heard({ seconds: 0.5 })
  expect(missed.seconds).toBeCloseTo(0.45, 9)
  expect(console.info).toHaveBeenLastCalledWith('[recording] 네이티브 출력 지연 지금 경로 0.500초, 폰 스피커 0.050초, 보정 0.450초')
  missed.heard({ seconds: 0.51 })
  expect(missed.seconds).toBeCloseTo(0.46, 9)
  expect(console.info).toHaveBeenCalledTimes(1)
  missed.heard({ seconds: 0.58 })
  expect(missed.seconds).toBeCloseTo(0.53, 9)
  expect(console.info).toHaveBeenCalledTimes(2)
  missed.follow('')
  expect(native.watchOutputDelay).toHaveBeenCalledTimes(2)
  expect(missed.seconds).toBe(0)
  missed.heard({ seconds: 0.07 })
  expect(missed.seconds).toBe(0)
})

it('폰 스피커 기준값은 모를 때만 따로 재고, 폰 스피커로 나갈 때 잰 값으로 갱신한다', async () => {
  const first = new MissedOutput()
  first.follow('Buds'); await flush()
  expect(native.speakerDelay).toHaveBeenCalledOnce()
  first.follow(''); first.heard({ seconds: 0.08 })
  const next = new MissedOutput()
  next.follow('Buds'); await flush()
  expect(native.speakerDelay).toHaveBeenCalledOnce()
  next.heard({ seconds: 0.5 })
  expect(next.seconds).toBeCloseTo(0.42, 9)
})

it('기기마다 마지막 보정을 기억해 새로 잴 때까지 쓰고, 기준값을 모르면 보정하지 않는다', async () => {
  native.speakerDelay.mockResolvedValue({})
  const unknown = new MissedOutput()
  unknown.follow('Buds'); await flush()
  unknown.heard({ seconds: 0.5 })
  expect(unknown.seconds).toBe(0)
  native.speakerDelay.mockResolvedValue({ seconds: 0.05 })
  const first = new MissedOutput()
  first.follow('Buds'); await flush()
  expect(first.seconds).toBe(0)
  first.heard({ seconds: 0.5 })
  const next = new MissedOutput()
  next.follow('Buds')
  expect(next.seconds).toBeCloseTo(0.45, 9)
})

it('화면을 떠나면 재기를 멈추고 늦게 온 값은 쓰지 않으며, 다시 오면 같은 기기라도 다시 잰다', async () => {
  const missed = new MissedOutput()
  missed.follow('Buds'); await flush()
  missed.stop()
  expect(native.stopOutputDelay).toHaveBeenCalledOnce()
  missed.heard({ seconds: 0.5 })
  expect(missed.seconds).toBe(0)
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
