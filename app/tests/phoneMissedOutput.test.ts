import { beforeEach, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({ outputDelay: vi.fn() }))
vi.mock('@/phone/native', () => ({ stage: native }))
import { MissedOutput, missedOutput } from '@/phone/recording/missedOutput'

const answer = () => { let resolve: (value: object) => void = () => {}, reject: () => void = () => {}; const promise = new Promise((ok, no) => { resolve = ok; reject = no }); native.outputDelay.mockReturnValueOnce(promise); return { resolve, reject } }
const flush = () => new Promise((resolve) => { setTimeout(resolve, 0) })
beforeEach(() => { native.outputDelay.mockReset(); vi.spyOn(console, 'info').mockImplementation(() => {}) })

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
  again.resolve({ route: 0.48, speaker: 0.04 }); speaker.resolve({ route: 0.04, speaker: 0.04 }); await flush()
  expect(missed.seconds).toBeCloseTo(0.44, 9)
})

it('재지 못했거나 화면을 떠났다가 오면 같은 기기라도 다시 잰다', async () => {
  const missed = new MissedOutput()
  const failed = answer()
  missed.follow('Buds')
  failed.reject(); await flush()
  answer(); missed.follow('Buds')
  expect(native.outputDelay).toHaveBeenCalledTimes(2)
  missed.stop()
  answer(); missed.follow('Buds')
  expect(native.outputDelay).toHaveBeenCalledTimes(3)
})
