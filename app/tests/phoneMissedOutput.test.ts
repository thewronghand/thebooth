import { beforeEach, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({ outputDelay: vi.fn(), stopOutputDelay: vi.fn(async () => {}) }))
vi.mock('@/phone/native', () => ({ stage: native }))
import { MissedOutput, missedOutput } from '@/phone/recording/missedOutput'

let stored: Map<string, string>
const answer = () => { let resolve: (value: object) => void = () => {}, reject: () => void = () => {}; const promise = new Promise((ok, no) => { resolve = ok; reject = no }); native.outputDelay.mockReturnValueOnce(promise); return { resolve, reject } }
const flush = () => new Promise((resolve) => { setTimeout(resolve, 0) })
beforeEach(() => {
  native.outputDelay.mockReset(); native.stopOutputDelay.mockClear(); stored = new Map()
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

it('소리 나는 기기가 바뀔 때만 다시 재고, 바뀌는 동안과 늦게 온 옛 경로 답은 보정에 쓰지 않는다', async () => {
  const missed = new MissedOutput()
  const buds = answer()
  missed.follow('Buds')
  missed.follow('Buds')
  expect(native.outputDelay).toHaveBeenCalledTimes(1)
  buds.resolve({ route: 0.5, speaker: 0.05 }); await flush()
  expect(missed.seconds).toBeCloseTo(0.45, 9)
  expect(console.info).toHaveBeenCalledWith('[recording] 네이티브 출력 지연 지금 경로 0.500초, 폰 스피커 0.050초, 보정 0.450초')
  const speaker = answer()
  const again = answer()
  missed.follow('')
  expect(missed.seconds).toBe(0)
  missed.follow('Buds')
  again.resolve({ route: 0.48 }); speaker.resolve({ route: 0.04, speaker: 0.04 }); await flush()
  expect(missed.seconds).toBeCloseTo(0.43, 9)
})

it('폰 스피커 기준값은 모를 때만 재고, 기기마다 마지막 보정을 기억해 다시 재는 동안 쓴다', async () => {
  const first = new MissedOutput()
  const measured = answer()
  first.follow('Buds')
  expect(native.outputDelay).toHaveBeenLastCalledWith({ speaker: true })
  measured.resolve({ route: 0.5, speaker: 0.05 }); await flush()
  const next = new MissedOutput()
  const later = answer()
  next.follow('Buds')
  expect(native.outputDelay).toHaveBeenLastCalledWith({ speaker: false })
  expect(next.seconds).toBeCloseTo(0.45, 9)
  later.resolve({ route: 0.55 }); await flush()
  expect(next.seconds).toBeCloseTo(0.5, 9)
})

it('재지 못했거나 화면을 떠났다가 오면 같은 기기라도 다시 재고, 떠날 때 재던 것을 멈춘다', async () => {
  const missed = new MissedOutput()
  const failed = answer()
  missed.follow('Buds')
  failed.reject(); await flush()
  answer(); missed.follow('Buds')
  expect(native.outputDelay).toHaveBeenCalledTimes(2)
  missed.stop()
  expect(native.stopOutputDelay).toHaveBeenCalledOnce()
  answer(); missed.follow('Buds')
  expect(native.outputDelay).toHaveBeenCalledTimes(3)
})
