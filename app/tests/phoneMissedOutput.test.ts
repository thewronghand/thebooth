import { beforeEach, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({ watchOutputDelay: vi.fn(async () => {}), speakerDelay: vi.fn(), stopOutputDelay: vi.fn(async () => {}) }))
vi.mock('@/phone/native', () => ({ stage: native }))
import { MissedOutput, missedOutput } from '@/phone/recording/missedOutput'

let stored: Map<string, string>
const MEMORY = 'thebooth.phone.output-delay.v1'
const flush = () => new Promise((resolve) => { setTimeout(resolve, 0) })
beforeEach(() => {
  vi.clearAllMocks(); native.watchOutputDelay.mockResolvedValue(undefined); native.speakerDelay.mockResolvedValue({ seconds: 0.05 }); stored = new Map([[MEMORY, JSON.stringify({ '#chromium': 0.2 })]])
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
  expect(missed.extra(0.2)).toBeCloseTo(0.45, 9)
  expect(console.info).toHaveBeenLastCalledWith('[recording] 네이티브 출력 지연 지금 경로 0.500초, 폰 스피커 0.050초, 차이 0.450초, 폰 스피커일 때 웹뷰 outputLatency 0.200초')
  missed.heard({ seconds: 0.51 })
  expect(missed.extra(0.2)).toBeCloseTo(0.46, 9)
  expect(console.info).toHaveBeenCalledTimes(1)
  missed.heard({ seconds: 0.58 })
  expect(missed.extra(0.2)).toBeCloseTo(0.53, 9)
  expect(console.info).toHaveBeenCalledTimes(2)
  missed.follow('')
  expect(native.watchOutputDelay).toHaveBeenCalledTimes(2)
  expect(missed.extra(0.2)).toBe(0)
  missed.heard({ seconds: 0.07 })
  expect(missed.extra(0.2)).toBe(0)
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
  expect(next.extra(0.2)).toBeCloseTo(0.42, 9)
})

it('기기마다 마지막 보정을 기억해 새로 잴 때까지 쓰고, 기준값을 모르면 보정하지 않는다', async () => {
  native.speakerDelay.mockResolvedValue({})
  const unknown = new MissedOutput()
  unknown.follow('Buds'); await flush()
  unknown.heard({ seconds: 0.5 })
  expect(unknown.extra(0.2)).toBe(0)
  native.speakerDelay.mockResolvedValue({ seconds: 0.05 })
  const first = new MissedOutput()
  first.follow('Buds'); await flush()
  expect(first.extra(0.2)).toBe(0)
  first.heard({ seconds: 0.5 })
  const next = new MissedOutput()
  next.follow('Buds')
  expect(next.extra(0.2)).toBeCloseTo(0.45, 9)
})

it('화면을 떠나면 재기를 멈추고 늦게 온 값은 쓰지 않으며, 다시 오면 같은 기기라도 다시 잰다', async () => {
  const missed = new MissedOutput()
  missed.follow('Buds'); await flush()
  missed.stop()
  expect(native.stopOutputDelay).toHaveBeenCalledOnce()
  missed.heard({ seconds: 0.5 })
  expect(missed.extra(0.2)).toBe(0)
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

it('웹뷰가 이미 블루투스 지연을 세어 outputLatency가 크면 그만큼 덜 더하고, 넘치면 더하지 않는다', async () => {
  stored.set(MEMORY, JSON.stringify({ '#chromium': 0.216, '': 0.079 }))
  const missed = new MissedOutput()
  missed.follow('Buds'); await flush()
  missed.heard({ seconds: 0.079 + 0.198 })
  expect(missed.extra(0.2)).toBeCloseTo(0.216 + 0.198 - 0.2, 9)
  expect(missed.extra(0.464)).toBe(0)
  expect(missed.extra(0.3)).toBeCloseTo(0.216 + 0.198 - 0.3, 9)
  missed.heard({ seconds: 0.079 })
  expect(missed.extra(0.15)).toBe(0)
})

it('폰 스피커일 때 웹뷰 outputLatency를 기억해 두고, 모르는 동안은 더하지 않는다', async () => {
  stored.clear()
  const missed = new MissedOutput()
  missed.follow('Buds'); await flush()
  missed.heard({ seconds: 0.5 })
  expect(missed.extra(0.2)).toBe(0)
  missed.follow('')
  expect(missed.extra(0.216)).toBe(0)
  expect(missed.extra(0)).toBe(0)
  missed.follow('Buds')
  missed.heard({ seconds: 0.5 })
  expect(missed.extra(0.2)).toBeCloseTo(0.216 + 0.45 - 0.2, 9)
  expect(new MissedOutput().extra(0.2)).toBe(0)
  const later = new MissedOutput()
  later.follow('Buds')
  expect(later.extra(0.2)).toBeCloseTo(0.216 + 0.45 - 0.2, 9)
})
