import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NetworkError, type Api, type VisualizerPreview, type VisualizerPreviewRequest } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { VISUALIZER_DELAY_MS, VISUALIZER_POLL_MS, VisualizerLayer, layerStyle, makingLabel, type VisualizerMaking } from '@/features/editor/VisualizerLayer'

const request: VisualizerPreviewRequest = { resolution: '1280x720', box_opacity: 60, square_view: 'graph', wide_view: 'bars', box_tone: 'dark', semitones: 0 }
const box: [number, number, number, number] = [40, 448, 1240, 708]
let harness: HookHarness | undefined
let player: { currentTime: number; duration: number; paused: boolean; seeking: boolean; play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn> }
let clock: { current: { currentTime: number } }

beforeEach(() => {
  vi.useFakeTimers()
  player = { currentTime: 0, duration: Number.NaN, paused: true, seeking: false, play: vi.fn(async () => { player.paused = false }), pause: vi.fn(() => { player.paused = true }) }
  clock = { current: { currentTime: 3 } }
  vi.stubGlobal('window', { requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(() => fn(0), 16), cancelAnimationFrame: clearTimeout })
  vi.stubGlobal('document', { hidden: false, addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

type FakeJob = string | { status: string; progress?: number | null; error?: string | null }
function fakeApi(answers: VisualizerPreview[], statuses: FakeJob[] = []) {
  const start = vi.fn(async () => answers.shift() ?? { key: null })
  const getJob = vi.fn(async () => {
    const next = statuses.shift() ?? 'running'
    return typeof next === 'string' ? { status: next, progress: null, error: null } : { progress: null, error: null, ...next }
  })
  return { api: { startVisualizerPreview: start, getJob, visualizerPreviewUrl: (id: string, key: string) => `media/${id}/${key}` } as unknown as Api, start, getJob }
}

function mount(api: Api, props: { playing?: boolean; position?: number; request?: VisualizerPreviewRequest; revision?: string; onMaking?: (making: VisualizerMaking | null) => void } = {}) {
  const state = { playing: false, position: 0, request, revision: 'ready', ...props }
  harness = new HookHarness(() => {
    const tree = VisualizerLayer({ api, songId: 'song', request: state.request, revision: state.revision, audio: clock as never, playing: state.playing, position: state.position, onMaking: state.onMaking })
    const shown = findElement(tree, (item) => item.type === 'video')
    if (shown) (shown.props.ref as { current: unknown }).current = player
    return tree
  })
  return state
}
const layer = (): Element | undefined => findElement(harness!.tree, (item) => item.type === 'video')
const status = (): Element | undefined => findElement(harness!.tree, (item) => item.props.role === 'status')
const statusText = (): string => [status()?.props.children].flat(2).filter((part) => typeof part === 'string').join('')
const settle = async (ms: number) => { await harness!.flush(); await vi.advanceTimersByTimeAsync(ms); await harness!.flush() }

it('레이어 상자를 화면 비율로 놓는다', () => {
  expect(layerStyle(box)).toEqual({ left: '3.125%', top: '62.22222222222222%', width: '93.75%', height: '36.11111111111111%' })
})

it('만드는 동안 영상은 깔지 않다가, 작업이 끝나면 다시 물어 받은 영상을 깐다', async () => {
  const { api, start, getJob } = fakeApi([{ key: 'k1', box, job_id: 'j1' }, { key: 'k1', box, ready: true }], ['running', 'done'])
  mount(api)
  await settle(VISUALIZER_DELAY_MS)
  expect(start).toHaveBeenCalledWith('song', request, expect.anything())
  expect(getJob).toHaveBeenCalledTimes(1)
  expect(layer()).toBeUndefined()
  await settle(VISUALIZER_POLL_MS)
  expect(getJob).toHaveBeenCalledTimes(2)
  expect(start).toHaveBeenCalledTimes(2)
  const video = layer()!
  expect(video.props).toEqual(expect.objectContaining({ src: 'media/song/k1', muted: true, className: 'pointer-events-none absolute', style: layerStyle(box) }))
  expect(video.props.controls).toBeUndefined()
  expect(player.currentTime).toBe(3)
})

it('설정이 바뀌면 이전 영상을 내리고 새로 만든 것으로 바꾼다', async () => {
  const { api, start } = fakeApi([{ key: 'k1', box, ready: true }, { key: 'k2', box: [40, 448, 300, 708], ready: true }])
  const state = mount(api)
  await settle(VISUALIZER_DELAY_MS)
  expect(layer()?.props.src).toBe('media/song/k1')
  state.request = { ...request, semitones: 2 }; harness!.rerender(); await harness!.flush()
  expect(layer()).toBeUndefined()
  await settle(VISUALIZER_DELAY_MS)
  expect(start).toHaveBeenLastCalledWith('song', { ...request, semitones: 2 }, expect.anything())
  expect(layer()?.props.src).toBe('media/song/k2')
})

it('재생 시계를 따라 재생·멈춤·위치를 맞춘다', async () => {
  const { api } = fakeApi([{ key: 'k1', box, ready: true }])
  const state = mount(api)
  await settle(VISUALIZER_DELAY_MS)
  expect(player.play).not.toHaveBeenCalled()
  state.playing = true; harness!.rerender(); await harness!.flush()
  expect(player.play).toHaveBeenCalled()
  clock.current.currentTime = 10
  await vi.advanceTimersByTimeAsync(20)
  expect(player.currentTime).toBe(10)
  player.currentTime = 10.05; clock.current.currentTime = 10.1
  await vi.advanceTimersByTimeAsync(20)
  expect(player.currentTime).toBe(10.05)
  state.playing = false; harness!.rerender(); await harness!.flush()
  expect(player.paused).toBe(true)
  clock.current.currentTime = 42; state.position = 42; harness!.rerender(); await harness!.flush()
  expect(player.currentTime).toBe(42)
})

it('그릴 칸이 없거나 작업이 취소되면 아무것도 깔지 않고, 실패하면 알린다', async () => {
  const off = fakeApi([{ key: null }])
  mount(off.api)
  await settle(VISUALIZER_DELAY_MS)
  expect(layer()).toBeUndefined()
  harness!.unmount()
  const cancelled = fakeApi([{ key: 'k1', box, job_id: 'j1' }], ['cancelled'])
  mount(cancelled.api)
  await settle(VISUALIZER_DELAY_MS + VISUALIZER_POLL_MS)
  expect(cancelled.start).toHaveBeenCalledOnce()
  expect(layer()).toBeUndefined()
  expect(findElement(harness!.tree, (item) => item.props.role === 'status')).toBeUndefined()
  harness!.unmount()
  const failed = fakeApi([{ key: 'k1', box, job_id: 'j1' }], ['failed'])
  mount(failed.api)
  await settle(VISUALIZER_DELAY_MS + VISUALIZER_POLL_MS)
  expect(statusText()).toBe('비주얼라이저 미리보기를 만들지 못했습니다.')
})

it('만드는 동안 차례 대기·진행률을 알리고, 다 되거나 사라지면 거둔다', async () => {
  const onMaking = vi.fn()
  const { api } = fakeApi([{ key: 'k1', box, job_id: 'j1' }, { key: 'k1', box, ready: true }], [{ status: 'queued' }, { status: 'running', progress: 0.42 }, 'done'])
  mount(api, { onMaking })
  await settle(VISUALIZER_DELAY_MS)
  expect(onMaking).not.toHaveBeenCalledWith({ progress: null, queued: false })
  expect(onMaking).toHaveBeenLastCalledWith({ progress: null, queued: true })
  await settle(VISUALIZER_POLL_MS)
  expect(onMaking).toHaveBeenLastCalledWith({ progress: 0.42, queued: false })
  expect(status()).toBeUndefined()
  await settle(VISUALIZER_POLL_MS)
  expect(layer()).toBeDefined()
  expect(onMaking).toHaveBeenLastCalledWith(null)
  onMaking.mockClear()
  harness!.unmount(); harness = undefined
  expect(onMaking).toHaveBeenLastCalledWith(null)
})

it('만드는 중에 설정이 바뀌면 앞선 진행률을 바로 거둔다', async () => {
  const onMaking = vi.fn()
  const { api } = fakeApi([{ key: 'k1', box, job_id: 'j1' }, { key: 'k2', box, ready: true }], [{ status: 'running', progress: 0.42 }])
  const state = mount(api, { onMaking })
  await settle(VISUALIZER_DELAY_MS)
  expect(onMaking).toHaveBeenLastCalledWith({ progress: 0.42, queued: false })
  state.request = { ...request, semitones: 2 }; harness!.rerender(); await harness!.flush()
  expect(onMaking).toHaveBeenLastCalledWith(null)
  state.request = request; harness!.rerender(); await harness!.flush()
  expect(onMaking).toHaveBeenLastCalledWith(null)
})

it('진행 문구는 차례 대기와 진행률을 구분한다', () => {
  expect(makingLabel({ progress: null, queued: true })).toBe('비주얼라이저를 만들 차례를 기다리는 중입니다.')
  expect(makingLabel({ progress: null, queued: false })).toBe('비주얼라이저를 만드는 중입니다.')
  expect(makingLabel({ progress: 0.42, queued: false })).toBe('비주얼라이저를 만드는 중입니다. 42%')
})

it('작업이 실패하면 작업이 남긴 이유를, 연결이 끊기면 그 안내를 보인다', async () => {
  const failed = fakeApi([{ key: 'k1', box, job_id: 'j1' }], [{ status: 'failed', error: '실패: 비주얼라이저 영상을 만들지 못했습니다: Unknown encoder' }])
  mount(failed.api)
  await settle(VISUALIZER_DELAY_MS)
  expect(statusText()).toBe('비주얼라이저 영상을 만들지 못했습니다: Unknown encoder')
  harness!.unmount()
  const offline = fakeApi([])
  offline.start.mockRejectedValueOnce(new NetworkError(new TypeError('fetch failed')))
  mount(offline.api)
  await settle(VISUALIZER_DELAY_MS)
  expect(statusText()).toBe('처리 엔진에 연결할 수 없습니다.')
  harness!.unmount()
  const broken = fakeApi([])
  broken.start.mockRejectedValueOnce(new TypeError('Unexpected token'))
  mount(broken.api)
  await settle(VISUALIZER_DELAY_MS)
  expect(statusText()).toBe('비주얼라이저 미리보기를 만들지 못했습니다.')
})

it('실패한 설정으로 돌아와 다시 만들면 옛 오류를 걷고 진행률을 알린다', async () => {
  const { api, start } = fakeApi([], [{ status: 'running', progress: 0.3 }])
  start.mockRejectedValueOnce(new NetworkError(new TypeError('fetch failed')))
  start.mockImplementationOnce(() => new Promise<VisualizerPreview>(() => {}))
  start.mockResolvedValueOnce({ key: 'k1', box, job_id: 'j1' })
  const onMaking = vi.fn()
  const state = mount(api, { onMaking })
  await settle(VISUALIZER_DELAY_MS)
  expect(statusText()).toBe('처리 엔진에 연결할 수 없습니다.')
  state.request = { ...request, semitones: 2 }; harness!.rerender(); await settle(VISUALIZER_DELAY_MS)
  state.request = request; harness!.rerender(); await settle(VISUALIZER_DELAY_MS)
  expect(start).toHaveBeenCalledTimes(3)
  expect(status()).toBeUndefined()
  expect(onMaking).toHaveBeenLastCalledWith({ progress: 0.3, queued: false })
})

it('받은 영상을 재생하지 못하면 알린다', async () => {
  const { api } = fakeApi([{ key: 'k1', box, ready: true }])
  mount(api)
  await settle(VISUALIZER_DELAY_MS)
  expect(status()).toBeUndefined()
  ;(layer()!.props.onError as () => void)(); await harness!.flush()
  expect(statusText()).toBe('비주얼라이저 미리보기 영상을 재생하지 못했습니다.')
  ;(layer()!.props.onLoadedData as () => void)(); await harness!.flush()
  expect(status()).toBeUndefined()
})

it('재생 시계가 영상 끝을 넘으면 멈춘 채 두고 다시 감거나 틀지 않는다', async () => {
  const { api } = fakeApi([{ key: 'k1', box, ready: true }])
  const state = mount(api)
  await settle(VISUALIZER_DELAY_MS)
  player.duration = 20
  state.playing = true; harness!.rerender(); await harness!.flush()
  expect(player.play).toHaveBeenCalledTimes(1)
  player.currentTime = 20; player.paused = false; clock.current.currentTime = 25
  await vi.advanceTimersByTimeAsync(20)
  expect(player.paused).toBe(true)
  player.play.mockClear()
  await vi.advanceTimersByTimeAsync(100)
  expect(player.play).not.toHaveBeenCalled()
  expect(player.currentTime).toBe(20)
  state.playing = false; clock.current.currentTime = 30; state.position = 30; harness!.rerender(); await harness!.flush()
  expect(player.currentTime).toBe(20)
})

it('레이어가 사라지면 만들던 미리보기 작업을 그만두게 한다', async () => {
  const { api, start } = fakeApi([{ key: 'k1', box, job_id: 'j1' }])
  mount(api)
  await settle(VISUALIZER_DELAY_MS)
  harness!.unmount(); harness = undefined
  await Promise.resolve(); await Promise.resolve()
  expect(start).toHaveBeenLastCalledWith('song', { ...request, square_view: 'off', wide_view: 'off' })
})
