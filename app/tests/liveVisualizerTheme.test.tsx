import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AnyLayout, Api, SquareView, VisualizerScene } from '@/lib/api'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const { livePainters, lookOf } = vi.hoisted(() => ({ livePainters: vi.fn(), lookOf: vi.fn<(...look: unknown[]) => object>(() => ({ shade: [[0, 'dark']], opacity: 60 })) }))
vi.mock('@/features/editor/live/live', () => ({ livePainters, lookOf }))
vi.mock('@/features/editor/live/fonts', () => ({ loadVisualizerFonts: () => Promise.resolve([]), registerFonts: () => Promise.resolve() }))
vi.mock('@/features/editor/live/spawnSlotWorker', () => import('./fixtures/slotWorkers'))
import { LiveVisualizer, type ShownScene } from '@/features/editor/live/LiveVisualizer'
import type { OutlinesOff } from '@/features/editor/outlines'
import type { SceneArrival } from '@/features/editor/useSteadyPreview'
import { applyLook, type Look } from '@/features/theme/theme'
import { FakeCanvas, office } from './fixtures/slotWorkers'

const root = { dataset: {}, classList: { toggle: () => false, contains: () => false } } as unknown as HTMLElement
const show = (look: Look) => applyLook(look, root)
let harness: HookHarness | undefined
const BOXES = { square: [640, 0, 1280, 360], wide: [0, 360, 640, 720], second: [640, 360, 1280, 720] }
const surface = new Proxy({}, { get: () => () => {}, set: () => true })
const clock = { currentTime: 5 }
const settle = async () => { for (let turn = 0; turn < 4; turn += 1) { await harness!.flush(); office.frame() } }

beforeEach(() => {
  office.reset()
  livePainters.mockReset().mockReturnValue([])
  vi.stubGlobal('window', office.window)
  vi.stubGlobal('OffscreenCanvas', FakeCanvas)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterEach(() => { harness?.unmount(); harness = undefined; show({ theme: 'default', mode: 'light' }); vi.unstubAllGlobals() })

it('떠 있는 미리보기는 테마를 바꾸면 장면을 다시 받지 않고 그 테마의 그림체로 바뀐다', async () => {
  show({ theme: 'default', mode: 'light' })
  const getVisualizerScene = vi.fn().mockResolvedValue({ notes: [], shade: [], boxes: BOXES } as unknown as VisualizerScene)
  const api = { getVisualizerScene } as unknown as Api
  const drawRef: { current: (() => void) | null } = { current: null }
  harness = new HookHarness(() => {
    const tree = LiveVisualizer({ api, songId: 'song', square: 'radar', wide: 'bars', semitones: 0, opacity: 60, revision: 'r', audio: { current: clock }, drawRef, redraw: () => drawRef.current?.() })
    const canvas = findElement(tree, (item) => item.type === 'canvas')!
    ;(canvas.props.ref as { current: unknown }).current = { width: 1, height: 1, getBoundingClientRect: () => ({ width: 640, height: 360 }), getContext: () => surface }
    return tree
  })
  const style = async () => { await settle(); return livePainters.mock.lastCall?.[4] as unknown }
  await vi.waitFor(async () => expect(await style()).toBe('smooth'))
  show({ theme: 'rpg', mode: 'light' })
  expect(await style()).toBe('rpg')
  show({ theme: 'terminal', mode: 'dark' })
  expect(await style()).toBe('dots')
  expect(getVisualizerScene).toHaveBeenCalledTimes(1)
})

it('외곽선을 끄면 장면을 다시 받지 않고 그 칸만 테두리 없이 그린다', async () => {
  const getVisualizerScene = vi.fn().mockResolvedValue({ notes: [], shade: [], boxes: BOXES } as unknown as VisualizerScene)
  const api = { getVisualizerScene } as unknown as Api
  livePainters.mockReturnValue([{ box: [0, 0, 1, 1], spans: [[0, 10]], paint: () => {}, cover: () => {} }])
  let off: OutlinesOff = []
  const drawRef: { current: (() => void) | null } = { current: null }
  harness = new HookHarness(() => {
    const tree = LiveVisualizer({ api, songId: 'song', square: 'radar', wide: 'bars', semitones: 0, opacity: 60, outlinesOff: off, revision: 'r', audio: { current: clock }, drawRef, redraw: () => drawRef.current?.() })
    const canvas = findElement(tree, (item) => item.type === 'canvas')!
    ;(canvas.props.ref as { current: unknown }).current = { width: 1, height: 1, getBoundingClientRect: () => ({ width: 640, height: 360 }), getContext: () => surface }
    return tree
  })
  const drawn = async () => { await settle(); return lookOf.mock.lastCall?.[3] }
  await vi.waitFor(async () => expect(await drawn()).toEqual([]))
  off = ['wide']; harness.rerender()
  expect(await drawn()).toEqual(['wide'])
  expect(getVisualizerScene).toHaveBeenCalledTimes(1)
})

it('곡에서 정한 테마와 도트는 앱 테마를 바꿔도 그대로다', async () => {
  show({ theme: 'default', mode: 'light' })
  const api = { getVisualizerScene: vi.fn().mockResolvedValue({ notes: [], shade: [], boxes: BOXES }) } as unknown as Api
  const drawRef: { current: (() => void) | null } = { current: null }
  harness = new HookHarness(() => {
    const tree = LiveVisualizer({ api, songId: 'song', square: 'radar', wide: 'bars', semitones: 0, opacity: 60, theme: 'rpg', dots: false, revision: 'r', audio: { current: clock }, drawRef, redraw: () => drawRef.current?.() })
    const canvas = findElement(tree, (item) => item.type === 'canvas')!
    ;(canvas.props.ref as { current: unknown }).current = { width: 1, height: 1, getBoundingClientRect: () => ({ width: 640, height: 360 }), getContext: () => surface }
    return tree
  })
  const drawn = async () => { await settle(); return livePainters.mock.lastCall?.slice(4) as unknown }
  await vi.waitFor(async () => expect(await drawn()).toEqual(['rpg', { dots: false }]))
  show({ theme: 'terminal', mode: 'dark' })
  expect(await drawn()).toEqual(['rpg', { dots: false }])
})

it('타이밍을 고치면 장면을 다시 받지 않고 새 시각의 낱말로 그린다', async () => {
  const getVisualizerScene = vi.fn().mockResolvedValue({ notes: [], shade: [], boxes: BOXES, words: [[1, 2, '작은', 0]] } as unknown as VisualizerScene)
  const api = { getVisualizerScene } as unknown as Api
  const shown: { words?: string } = {}
  const drawRef: { current: (() => void) | null } = { current: null }
  harness = new HookHarness(() => {
    const tree = LiveVisualizer({ api, songId: 'song', square: 'starwords', wide: 'off', semitones: 0, opacity: 60, revision: 'r', words: shown.words, audio: { current: clock }, drawRef, redraw: () => drawRef.current?.() })
    const canvas = findElement(tree, (item) => item.type === 'canvas')!
    ;(canvas.props.ref as { current: unknown }).current = { width: 1, height: 1, getBoundingClientRect: () => ({ width: 640, height: 360 }), getContext: () => surface }
    return tree
  })
  const drawn = async () => { await settle(); return (livePainters.mock.lastCall?.[0] as VisualizerScene | undefined)?.words }
  await vi.waitFor(async () => expect(await drawn()).toEqual([[1, 2, '작은', 0]]))
  shown.words = '[[1.5,2.5,"작은",0]]'; harness.rerender()
  expect(await drawn()).toEqual([[1.5, 2.5, '작은', 0]])
  expect(getVisualizerScene).toHaveBeenCalledTimes(1)
})

const SPLIT = { second: 'graph' } as const

it('장면의 레이아웃이 화면에 보이는 자막의 레이아웃과 다르면 그리지 않는다', async () => {
  livePainters.mockReturnValue([{ box: [0, 0, 1, 1], spans: [[0, 10]], paint: () => {}, cover: () => { covered() } }])
  const covered = vi.fn()
  const api = { getVisualizerScene: vi.fn().mockResolvedValue({ notes: [], shade: [], boxes: BOXES, layout: { name: 'tall' } }) } as unknown as Api
  const context = new Proxy({}, { get: () => () => {}, set: () => true })
  let shownLayout: 'tall' | undefined = undefined
  const drawRef: { current: (() => void) | null } = { current: null }
  harness = new HookHarness(() => {
    const tree = LiveVisualizer({ api, songId: 'song', square: 'radar', wide: 'bars', split: SPLIT, layout: 'tall', shownLayout, semitones: 0, opacity: 60, revision: 'r', audio: { current: clock }, drawRef, redraw: () => drawRef.current?.() })
    const canvas = findElement(tree, (item) => item.type === 'canvas')!
    ;(canvas.props.ref as { current: unknown }).current = { width: 1280, height: 720, getBoundingClientRect: () => ({ width: 1280, height: 720 }), getContext: () => context }
    return tree
  })
  await settle(); drawRef.current!(); await settle()
  expect(covered).not.toHaveBeenCalled()
  shownLayout = 'tall'; harness.rerender(); await settle(); drawRef.current!(); await settle()
  expect(covered).toHaveBeenCalled()
})

interface Mounted { songId: string; square: SquareView; semitones?: number; layout?: AnyLayout; shownLayout?: AnyLayout }
function scenes(first: Mounted) {
  const requests: { songId: string; resolve: (scene: object) => void; reject: (reason: Error) => void }[] = []
  const api = { getVisualizerScene: vi.fn((songId: string) => new Promise((resolve, reject) => { requests.push({ songId, resolve, reject }) })) } as unknown as Api
  const onShown = vi.fn<(scene: ShownScene | null) => void>(); const onArrival = vi.fn<(arrival: SceneArrival) => void>()
  const props = { ...first }
  const drawRef: { current: (() => void) | null } = { current: null }
  harness = new HookHarness(() => {
    const tree = LiveVisualizer({ api, wide: 'bars', semitones: 0, opacity: 60, revision: 'r', audio: { current: clock }, drawRef, redraw: () => drawRef.current?.(), onShown, onArrival, ...props })
    const canvas = findElement(tree, (item) => item.type === 'canvas')!
    ;(canvas.props.ref as { current: unknown }).current = { width: 1, height: 1, getBoundingClientRect: () => ({ width: 640, height: 360 }), getContext: () => surface }
    return tree
  })
  return {
    requests, onArrival, settle,
    change: async (patch: Partial<Mounted>) => { Object.assign(props, patch); harness!.rerender(); await settle() },
    answer: async (index: number, name: string, layout?: AnyLayout) => { requests[index].resolve({ name, notes: [], shade: [], boxes: BOXES, layout: layout && { name: layout } }); await settle() },
    seen: () => { const scene = onShown.mock.lastCall?.[0]; return scene ? [(scene.data as unknown as { name: string }).name, scene.views.square] : null },
    alert: () => findElement(harness!.tree, (item) => item.props.role === 'status')?.props.children
  }
}

it('같은 곡에서 그림을 바꾸면 새 자료가 올 때까지 앞 자료를 앞 그림으로 그리고, 새 자료와 함께 바뀐다', async () => {
  const { requests, settle, change, answer, seen } = scenes({ songId: 'song', square: 'radar' })
  await settle(); await answer(0, 'first')
  expect(seen()).toEqual(['first', 'radar'])
  livePainters.mockClear()
  await change({ square: 'spectrum' }); await change({ semitones: 2 })
  expect(requests).toHaveLength(2)
  expect(seen()).toEqual(['first', 'radar'])
  expect(livePainters.mock.calls.map((call) => call.slice(1, 4))).toEqual([['radar', 'off', 2], ['off', 'bars', 2]])
  await answer(1, 'second')
  expect(seen()).toEqual(['second', 'spectrum'])
  expect(livePainters.mock.calls.slice(-2).map((call) => call.slice(1, 3))).toEqual([['spectrum', 'off'], ['off', 'bars']])
})

it('레이아웃을 바꾸면 자막과 장면 중 무엇이 먼저 와도 맞는 자료를 그려 빈 화면이 끼지 않는다', async () => {
  const { settle, change, answer, seen, onArrival } = scenes({ songId: 'song', square: 'radar', layout: 'tall', shownLayout: 'tall' })
  await settle(); await answer(0, 'tall', 'tall')
  await change({ layout: 'sheet', square: 'graph' })
  expect(onArrival.mock.lastCall).toEqual([null])
  await answer(1, 'sheet', 'sheet')
  expect(onArrival.mock.lastCall).toEqual([{ layout: 'sheet' }])
  expect(seen()).toEqual(['tall', 'radar'])
  await change({ shownLayout: 'sheet' })
  expect(seen()).toEqual(['sheet', 'graph'])
})

it('다른 곡으로 바뀌면 앞 곡의 자료를 그리지 않고, 늦게 온 앞 곡의 응답도 버린다', async () => {
  const { requests, settle, change, answer, seen } = scenes({ songId: 'song', square: 'radar' })
  await settle(); await answer(0, 'first')
  await change({ square: 'graph' }); await change({ songId: 'other' })
  expect(requests.map(({ songId }) => songId)).toEqual(['song', 'song', 'other'])
  expect(seen()).toBeNull()
  await answer(1, 'late'); expect(seen()).toBeNull()
  await answer(2, 'other'); expect(seen()).toEqual(['other', 'graph'])
})

it('새 자료를 받지 못하면 앞 그림을 지우고 오류를 보인다', async () => {
  const { requests, settle, change, answer, seen, alert, onArrival } = scenes({ songId: 'song', square: 'radar' })
  await settle(); await answer(0, 'first')
  await change({ square: 'graph' })
  requests[1].reject(new Error('')); await settle()
  expect([seen(), typeof alert(), onArrival.mock.lastCall]).toEqual([null, 'string', ['failed']])
})
