import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Api, VisualizerScene } from '@/lib/api'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const { livePainters } = vi.hoisted(() => ({ livePainters: vi.fn() }))
vi.mock('@/features/editor/live/live', () => ({ livePainters, shadeOf: () => [[0, 'dark']] }))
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
