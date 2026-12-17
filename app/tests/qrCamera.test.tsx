import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { findElement, HookHarness } from './hookHarness'

const decode = vi.hoisted(() => vi.fn<() => string>())
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('qr/decode.js', () => ({ default: decode }))
import { QrCamera } from '@/phone/QrCamera'

type Camera = { stop: ReturnType<typeof vi.fn>; stream: { getTracks: () => { stop: () => void }[] }; open: () => void; refuse: (error: Error) => void }
const props = { onText: vi.fn(), onProblem: vi.fn() }
let cameras: Camera[]
let page: EventTarget & { hidden: boolean }
let harness: HookHarness
let screen: { videoWidth: number; videoHeight: number; srcObject: unknown }

const flush = async (): Promise<void> => { for (let i = 0; i < 4; i += 1) { await vi.advanceTimersByTimeAsync(0); await harness.flush() } }
const hide = async (hidden: boolean): Promise<void> => { page.hidden = hidden; page.dispatchEvent(new Event('visibilitychange')); await flush() }
const open = async (index: number): Promise<void> => { cameras[index].open(); await flush() }

beforeEach(async () => {
  vi.useFakeTimers(); vi.clearAllMocks(); decode.mockReturnValue('QR 내용'); cameras = []
  screen = { videoWidth: 1280, videoHeight: 720, srcObject: null }
  const canvas = { getContext: () => ({ drawImage: () => {}, getImageData: () => ({}) }) }
  page = Object.assign(new EventTarget(), { hidden: false, createElement: () => canvas })
  vi.stubGlobal('document', page)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise((resolve, reject) => {
    const stop = vi.fn()
    const stream = { getTracks: () => [{ stop }] }
    cameras.push({ stop, stream, open: () => resolve(stream), refuse: reject })
  }) } })
  harness = new HookHarness(() => QrCamera(props)); await harness.flush()
  const video = findElement(harness.tree, (item) => item.type === 'video')!
  ;(video.props.ref as { current: unknown }).current = screen
})
afterEach(() => { harness.unmount(); vi.useRealTimers(); vi.unstubAllGlobals() })

it('카메라가 열리면 읽고, 화면을 닫으면 카메라를 끄고 더 읽지 않는다', async () => {
  await open(0)
  expect(screen.srcObject).toBe(cameras[0].stream)
  await vi.advanceTimersByTimeAsync(200); expect(props.onText).toHaveBeenCalledWith('QR 내용')
  expect(cameras[0].stop).not.toHaveBeenCalled()
  harness.unmount(); expect(cameras[0].stop).toHaveBeenCalled()
  props.onText.mockClear(); await vi.advanceTimersByTimeAsync(1000); expect(props.onText).not.toHaveBeenCalled()
})

it('다른 앱으로 나가면 카메라를 끄고, 돌아오면 새로 켠다', async () => {
  await open(0)
  await hide(true); expect(cameras[0].stop).toHaveBeenCalled(); expect(cameras).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(1000); expect(props.onText).not.toHaveBeenCalled()
  await hide(false); expect(cameras).toHaveLength(2)
  await open(1); expect(screen.srcObject).toBe(cameras[1].stream); expect(cameras[1].stop).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(200); expect(props.onText).toHaveBeenCalled()
})

it('닫은 뒤에 늦게 열린 카메라는 바로 끈다', async () => {
  harness.unmount(); cameras[0].open(); await vi.advanceTimersByTimeAsync(1000)
  expect(cameras[0].stop).toHaveBeenCalledOnce(); expect(screen.srcObject).toBeNull(); expect(props.onText).not.toHaveBeenCalled()
})

it('열지 못하면 권한 거부와 그 밖의 문제를 나눠 알리고, 닫은 뒤에는 알리지 않는다', async () => {
  cameras[0].refuse(new DOMException('', 'NotAllowedError')); await flush()
  expect(props.onProblem).toHaveBeenCalledExactlyOnceWith('denied')
  await hide(true); await hide(false); expect(cameras).toHaveLength(1)
  harness.unmount(); harness = new HookHarness(() => QrCamera(props)); await harness.flush()
  cameras[1].refuse(new DOMException('', 'NotReadableError')); await flush()
  expect(props.onProblem).toHaveBeenLastCalledWith('unavailable')
  harness.unmount(); harness = new HookHarness(() => QrCamera(props)); await harness.flush()
  harness.unmount(); cameras[2].refuse(new DOMException('', 'NotAllowedError')); await vi.advanceTimersByTimeAsync(10)
  expect(props.onProblem).toHaveBeenCalledTimes(2)
})
