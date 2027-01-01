import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Skeleton } from '@thewrong/ui'
import type { AnyLayout, Api, VisualizerScene } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const { paintFrame } = vi.hoisted(() => ({ paintFrame: vi.fn<(...drawn: unknown[]) => void>() }))
vi.mock('@/features/editor/live/slot', () => ({ paintFrame }))
vi.mock('@/features/editor/live/live', () => ({ livePainters: ({ boxes }: VisualizerScene) => Object.values(boxes).map((box) => ({ box })), lookOf: () => ({ shade: [[0, 'dark']], opacity: 60 }) }))
vi.mock('@/features/editor/live/fonts', () => ({ loadVisualizerFonts: () => Promise.resolve() }))
import { LiveVisualizer } from '@/features/editor/live/LiveVisualizer'
import { SlotSkeletons } from '@/features/editor/live/SlotSkeletons'

function all(node: ReactNode, match: (item: Element) => boolean): Element[] {
  const found: Element[] = []
  findElement(node, (item) => { if (match(item)) found.push(item); return false })
  return found
}

type Props = Parameters<typeof LiveVisualizer>[0]
const slots: VisualizerScene['boxes'] = { square: [640, 0, 1280, 360], wide: [0, 360, 640, 720], second: [640, 360, 1280, 720] }
let harness: HookHarness | undefined
let requests: { resolve: (scene: object) => void; reject: (reason: Error) => void }[]
let props: Partial<Props>

beforeEach(() => {
  requests = []
  paintFrame.mockReset()
  props = { square: 'radar', wide: 'bars', split: { second: 'off' }, layout: 'tall', shownLayout: 'tall', slots }
  vi.stubGlobal('window', { devicePixelRatio: 1, matchMedia: () => ({ addEventListener: () => {}, removeEventListener: () => {} }) })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

async function settle(): Promise<void> { await harness!.flush(); await harness!.flush() }
async function mount(): Promise<void> {
  const api = { getVisualizerScene: () => new Promise((resolve, reject) => { requests.push({ resolve, reject }) }) } as unknown as Api
  harness = new HookHarness(() => {
    const tree = LiveVisualizer({ api, songId: 'song', semitones: 0, opacity: 60, revision: 'r', audio: { current: { currentTime: 0 } }, drawRef: { current: null }, ...props } as Props)
    const canvas = findElement(tree, (item) => item.type === 'canvas')!
    ;(canvas.props.ref as { current: unknown }).current = { width: 1, height: 1, getBoundingClientRect: () => ({ width: 640, height: 360 }), getContext: () => ({ setTransform: () => {}, clearRect: () => {} }) }
    return tree
  })
  await settle()
}
async function change(patch: Partial<Props>): Promise<void> { Object.assign(props, patch); harness!.rerender(); await settle() }
async function answer(layout: AnyLayout = 'tall'): Promise<void> { requests.at(-1)!.resolve({ notes: [], shade: [], boxes: slots, layout: { name: layout } }); await settle() }
function waiting(): unknown[] {
  const item = findElement(harness!.tree, (found) => found.type === SlotSkeletons)
  const drawn = item ? SlotSkeletons(item.props as unknown as Parameters<typeof SlotSkeletons>[0]) : null
  return all(drawn, (found) => found.type === Skeleton).map((found) => found.key)
}

it('자료를 기다리는 동안 켜 둔 칸에만 스켈레톤을 보이고, 자료가 오면 걷는다', async () => {
  await mount()
  expect(waiting()).toEqual(['square', 'wide'])
  await answer()
  expect(waiting()).toEqual([])
})

const painted = () => (paintFrame.mock.lastCall?.[1] as { box: unknown }[]).map(({ box }) => box)

it('다른 비주얼라이저를 고르면 그 칸에만 보이고, 나머지 칸은 그대로 그린다', async () => {
  await mount(); await answer()
  expect(painted()).toEqual([slots.square, slots.wide, slots.second])
  await change({ square: 'spectrum' })
  expect(waiting()).toEqual(['square'])
  expect(painted()).toEqual([slots.wide, slots.second])
  await answer()
  expect(waiting()).toEqual([])
  expect(painted()).toEqual([slots.square, slots.wide, slots.second])
})

it('따라갈 소리를 바꾼 칸에도 보인다', async () => {
  await mount(); await answer()
  await change({ square: 'spectrum' }); await answer()
  await change({ split: { second: 'off', sources: { square: 'mr' } } })
  expect(waiting()).toEqual(['square'])
})

it('꺼져 있던 칸을 켜면 그 칸에만 보인다', async () => {
  await mount(); await answer()
  await change({ split: { second: 'graph' } })
  expect(waiting()).toEqual(['second'])
  await answer()
  expect(waiting()).toEqual([])
})

it('자료를 받지 못하면 걷고, 다시 기다리면 다시 보인다', async () => {
  await mount()
  requests[0].reject(new Error('실패')); await settle()
  expect(waiting()).toEqual([])
  await change({ revision: 'again' })
  expect(waiting()).toEqual(['square', 'wide'])
})

it('칸 자리를 모르거나 화면이 아직 앞 레이아웃이면 보이지 않는다', async () => {
  await mount()
  await change({ slots: undefined })
  expect(waiting()).toEqual([])
  await change({ slots, layout: 'collage' })
  expect(waiting()).toEqual([])
})

it('전체 배경에서 네모 칸을 켜면 그 자리에 걸친 긴 칸의 앞 그림도 감추고, 자리가 정해지면 긴 칸도 기다린다', async () => {
  const alone: VisualizerScene['boxes'] = { square: [40, 448, 300, 708], wide: [40, 598, 1240, 708] }
  const both: VisualizerScene['boxes'] = { ...alone, wide: [316, 598, 1240, 708] }
  Object.assign(props, { square: 'off', split: undefined, layout: undefined, shownLayout: undefined, slots: alone })
  await mount()
  requests[0].resolve({ notes: [], shade: [], boxes: alone }); await settle()
  expect(waiting()).toEqual([])
  paintFrame.mockClear()
  await change({ square: 'radar' })
  expect(waiting()).toEqual(['square'])
  expect(paintFrame).not.toHaveBeenCalled()
  await change({ slots: both })
  expect(waiting()).toEqual(['square', 'wide'])
  requests.at(-1)!.resolve({ notes: [], shade: [], boxes: both }); await settle()
  expect(waiting()).toEqual([])
  expect(painted()).toEqual([both.square, both.wide])
})
