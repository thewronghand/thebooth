import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Api, VisualizerScene } from '@/lib/api'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const { livePainters } = vi.hoisted(() => ({ livePainters: vi.fn() }))
vi.mock('@/features/editor/live/live', () => ({ livePainters, lookOf: () => ({ shade: [[0, 'dark']], opacity: 60 }) }))
vi.mock('@/features/editor/live/fonts', () => ({ loadVisualizerFonts: () => Promise.resolve() }))
import { LiveVisualizer } from '@/features/editor/live/LiveVisualizer'
import { applyLook, type Look } from '@/features/theme/theme'

const root = { dataset: {}, classList: { toggle: () => false, contains: () => false } } as unknown as HTMLElement
const show = (look: Look) => applyLook(look, root)
let harness: HookHarness | undefined

beforeEach(() => {
  livePainters.mockReset().mockReturnValue([])
  vi.stubGlobal('window', { devicePixelRatio: 1, matchMedia: () => ({ addEventListener: () => {}, removeEventListener: () => {} }) })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterEach(() => { harness?.unmount(); harness = undefined; show({ theme: 'default', mode: 'light' }); vi.unstubAllGlobals() })

it('떠 있는 미리보기는 테마를 바꾸면 장면을 다시 받지 않고 그 테마의 그림체로 바뀐다', async () => {
  show({ theme: 'default', mode: 'light' })
  const getVisualizerScene = vi.fn().mockResolvedValue({ notes: [], shade: [] } as unknown as VisualizerScene)
  const api = { getVisualizerScene } as unknown as Api
  harness = new HookHarness(() => {
    const tree = LiveVisualizer({ api, songId: 'song', square: 'radar', wide: 'bars', semitones: 0, opacity: 60, revision: 'r', audio: { current: null }, drawRef: { current: null } })
    const canvas = findElement(tree, (item) => item.type === 'canvas')!
    ;(canvas.props.ref as { current: unknown }).current = { width: 1, height: 1, getBoundingClientRect: () => ({ width: 640, height: 360 }), getContext: () => null }
    return tree
  })
  const style = async () => { await harness!.flush(); await harness!.flush(); return livePainters.mock.lastCall?.[4] as unknown }
  await vi.waitFor(async () => expect(await style()).toBe('smooth'))
  show({ theme: 'rpg', mode: 'light' })
  expect(await style()).toBe('rpg')
  show({ theme: 'terminal', mode: 'dark' })
  expect(await style()).toBe('dots')
  expect(getVisualizerScene).toHaveBeenCalledTimes(1)
})

it('곡에서 정한 테마와 도트는 앱 테마를 바꿔도 그대로다', async () => {
  show({ theme: 'default', mode: 'light' })
  const api = { getVisualizerScene: vi.fn().mockResolvedValue({ notes: [], shade: [] }) } as unknown as Api
  harness = new HookHarness(() => {
    const tree = LiveVisualizer({ api, songId: 'song', square: 'radar', wide: 'bars', semitones: 0, opacity: 60, theme: 'rpg', dots: false, revision: 'r', audio: { current: null }, drawRef: { current: null } })
    const canvas = findElement(tree, (item) => item.type === 'canvas')!
    ;(canvas.props.ref as { current: unknown }).current = { width: 1, height: 1, getBoundingClientRect: () => ({ width: 640, height: 360 }), getContext: () => null }
    return tree
  })
  const drawn = async () => { await harness!.flush(); await harness!.flush(); return livePainters.mock.lastCall?.slice(4) as unknown }
  await vi.waitFor(async () => expect(await drawn()).toEqual(['rpg', { dots: false }]))
  show({ theme: 'terminal', mode: 'dark' })
  expect(await drawn()).toEqual(['rpg', { dots: false }])
})

it('타이밍을 고치면 장면을 다시 받지 않고 새 시각의 낱말로 그린다', async () => {
  const getVisualizerScene = vi.fn().mockResolvedValue({ notes: [], shade: [], words: [[1, 2, '작은', 0]] } as unknown as VisualizerScene)
  const api = { getVisualizerScene } as unknown as Api
  const shown: { words?: string } = {}
  harness = new HookHarness(() => {
    const tree = LiveVisualizer({ api, songId: 'song', square: 'starwords', wide: 'off', semitones: 0, opacity: 60, revision: 'r', words: shown.words, audio: { current: null }, drawRef: { current: null } })
    const canvas = findElement(tree, (item) => item.type === 'canvas')!
    ;(canvas.props.ref as { current: unknown }).current = { width: 1, height: 1, getBoundingClientRect: () => ({ width: 640, height: 360 }), getContext: () => null }
    return tree
  })
  const drawn = async () => { await harness!.flush(); await harness!.flush(); return (livePainters.mock.lastCall?.[0] as VisualizerScene | undefined)?.words }
  await vi.waitFor(async () => expect(await drawn()).toEqual([[1, 2, '작은', 0]]))
  shown.words = '[[1.5,2.5,"작은",0]]'; harness.rerender()
  expect(await drawn()).toEqual([[1.5, 2.5, '작은', 0]])
  expect(getVisualizerScene).toHaveBeenCalledTimes(1)
})

const SPLIT = { second: 'graph' } as const

it('장면의 레이아웃이 화면에 보이는 자막의 레이아웃과 다르면 그리지 않는다', async () => {
  livePainters.mockReturnValue([{ box: [0, 0, 1, 1], spans: [[0, 10]], paint: () => {}, cover: () => { covered() } }])
  const covered = vi.fn()
  const api = { getVisualizerScene: vi.fn().mockResolvedValue({ notes: [], shade: [], layout: { name: 'tall' } }) } as unknown as Api
  const context = new Proxy({}, { get: () => () => {}, set: () => true })
  let shownLayout: 'tall' | undefined = undefined
  const drawRef: { current: (() => void) | null } = { current: null }
  harness = new HookHarness(() => {
    const tree = LiveVisualizer({ api, songId: 'song', square: 'radar', wide: 'bars', split: SPLIT, layout: 'tall', shownLayout, semitones: 0, opacity: 60, revision: 'r', audio: { current: { currentTime: 5 } as never }, drawRef })
    const canvas = findElement(tree, (item) => item.type === 'canvas')!
    ;(canvas.props.ref as { current: unknown }).current = { width: 1280, height: 720, getBoundingClientRect: () => ({ width: 1280, height: 720 }), getContext: () => context }
    return tree
  })
  await harness.flush(); await harness.flush(); drawRef.current!()
  expect(covered).not.toHaveBeenCalled()
  shownLayout = 'tall'; harness.rerender(); await harness.flush(); drawRef.current!()
  expect(covered).toHaveBeenCalled()
})
