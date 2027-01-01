import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Skeleton } from '@thewrong/ui'
import type { AnyLayout, Api, VisualizerScene } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const { paintFrame, livePainters } = vi.hoisted(() => ({ paintFrame: vi.fn<(...drawn: unknown[]) => void>(), livePainters: vi.fn<(...drawn: unknown[]) => unknown[]>() }))
vi.mock('@/features/editor/live/slot', async (original) => ({ ...await original<object>(), paintFrame }))
vi.mock('@/features/editor/live/live', () => ({ livePainters, lookOf: () => ({ shade: [[0, 'dark']], opacity: 60 }) }))
vi.mock('@/features/editor/live/fonts', () => ({ loadVisualizerFonts: () => Promise.resolve([]), registerFonts: () => Promise.resolve() }))
vi.mock('@/features/editor/live/spawnSlotWorker', () => import('./fixtures/slotWorkers'))
import { LiveVisualizer } from '@/features/editor/live/LiveVisualizer'
import { SlotSkeletons } from '@/features/editor/live/SlotSkeletons'
import { pictureArea } from '@/features/editor/live/slotDrawing'
import { FakeCanvas, office } from './fixtures/slotWorkers'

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
let composed: [number, number][]
let broken: unknown
const clock = { currentTime: 0 }

beforeEach(() => {
  requests = []
  composed = []
  broken = null
  clock.currentTime = 0
  office.reset()
  paintFrame.mockReset()
  livePainters.mockReset().mockReturnValue([{}])
  props = { square: 'radar', wide: 'bars', split: { second: 'off' }, layout: 'tall', shownLayout: 'tall', slots }
  vi.stubGlobal('window', office.window)
  vi.stubGlobal('OffscreenCanvas', FakeCanvas)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

const surface = { setTransform: () => {}, clearRect: () => { composed = [] }, drawImage: (_image: unknown, x: number, y: number) => { composed.push([x, y]) } }
const drawRef: { current: (() => void) | null } = { current: null }
function redraw(): void { try { drawRef.current?.(); broken = null } catch (error) { broken = error } }
async function settle(): Promise<void> { for (let turn = 0; turn < 4; turn += 1) { await harness!.flush(); office.frame() } await harness!.flush() }
async function mount(): Promise<void> {
  const api = { getVisualizerScene: () => new Promise((resolve, reject) => { requests.push({ resolve, reject }) }) } as unknown as Api
  harness = new HookHarness(() => {
    const element = { width: 640, height: 360, getBoundingClientRect: () => ({ width: 640, height: 360 }), getContext: () => surface }
    const tree = LiveVisualizer({ api, songId: 'song', semitones: 0, opacity: 60, revision: 'r', audio: { current: clock }, drawRef, redraw, ...props } as Props)
    const canvas = findElement(tree, (item) => item.type === 'canvas')!
    ;(canvas.props.ref as { current: unknown }).current = element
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

const painted = () => composed
const at = (...boxes: (readonly [number, number, number, number] | undefined)[]) => boxes.map((box) => { const { x, y } = pictureArea(box!, 0.5); return [x, y] })

it('다른 비주얼라이저를 고르면 그 칸에만 보이고, 나머지 칸은 그대로 그린다', async () => {
  props.split = { second: 'graph' }
  await mount(); await answer()
  expect(painted()).toEqual(at(slots.square, slots.wide, slots.second))
  await change({ square: 'spectrum' })
  expect(waiting()).toEqual(['square'])
  expect(painted()).toEqual(at(slots.wide, slots.second))
  await answer()
  expect(waiting()).toEqual([])
  expect(painted()).toEqual(at(slots.square, slots.wide, slots.second))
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
  expect(painted()).toEqual(at(both.square, both.wide))
})

it('자료가 와도 첫 그림이 도착할 때까지 스켈레톤을 두고, 먼저 도착한 칸부터 걷는다', async () => {
  await mount()
  office.hold()
  await answer()
  expect(waiting()).toEqual(['square', 'wide'])
  expect(painted()).toEqual([])
  office.release(); await settle()
  expect(waiting()).toEqual([])
  expect(painted()).toEqual(at(slots.square, slots.wide))
})

it('그림이 도착하기 전에 끈 칸에는 스켈레톤이 남지 않는다', async () => {
  await mount()
  office.hold()
  await answer()
  await change({ square: 'off' })
  expect(waiting()).toEqual(['wide'])
})

it('음표가 없어 그릴 것이 없으면 빈 그림으로 치고 스켈레톤을 걷는다', async () => {
  livePainters.mockReturnValue([])
  await mount(); await answer()
  expect(waiting()).toEqual([])
  expect(painted()).toEqual([])
})

it('키를 바꾸면 새 그림이 올 때까지 앞 그림을 두고 스켈레톤을 보이지 않는다', async () => {
  await mount(); await answer()
  office.hold()
  await change({ semitones: 2 })
  expect(waiting()).toEqual([])
  expect(painted()).toEqual(at(slots.square, slots.wide))
})

it('멈춘 채 그리기에 실패해도 다시 그리기를 불러 알리고, 스켈레톤을 걷으며, 다음 그림이 성공하면 사라진다', async () => {
  paintFrame.mockImplementation(() => { throw new Error('못 그림') })
  await mount(); await answer()
  expect(broken).toEqual(new Error('못 그림'))
  expect(waiting()).toEqual([])
  expect(office.waitingFrames).toBe(0)
  paintFrame.mockReset()
  clock.currentTime = 1; redraw(); await settle()
  expect(broken).toBeNull()
  expect(painted()).toEqual(at(slots.square, slots.wide))
})

it('멈춘 채 자리를 옮기면 그 자리의 그림까지 그리고 더는 요청하지 않는다', async () => {
  await mount(); await answer()
  office.hold()
  for (const moment of [1, 2, 3]) { clock.currentTime = moment; redraw() }
  office.release(); await settle()
  const moments = () => office.workers.map(({ posted }) => posted.flatMap((message) => message.type === 'paint' ? [message.paint.moment] : []))
  expect(moments()).toEqual([[0, 1, 3], [0, 1, 3]])
  redraw(); await settle()
  expect(moments()).toEqual([[0, 1, 3], [0, 1, 3]])
  expect(office.waitingFrames).toBe(0)
})

it('감춘 칸은 합치지도 요청하지도 않는다', async () => {
  await mount(); await answer()
  const paints = () => office.workers.map(({ posted }) => posted.filter(({ type }) => type === 'paint').length)
  expect(paints()).toEqual([1, 1])
  await change({ square: 'spectrum' })
  clock.currentTime = 1; redraw(); await settle()
  expect(paints()).toEqual([1, 2])
  expect(painted()).toEqual(at(slots.wide))
})

it('투명도만 바꾸면 자료를 다시 보내지 않고, 그림 종류를 바꿔도 Worker를 다시 쓰며, 칸을 끄거나 사라지면 멈춘다', async () => {
  await mount(); await answer()
  const sent = (type: string) => office.workers.map(({ posted }) => posted.filter((message) => message.type === type).length)
  await change({ opacity: 70 })
  expect([sent('scene'), sent('look'), sent('paint')]).toEqual([[1, 1], [2, 2], [2, 2]])
  await change({ square: 'spectrum' }); await answer()
  expect(office.workers.map(({ terminated }) => terminated)).toEqual([false, false])
  await change({ square: 'off' }); await answer()
  expect(office.workers.map(({ terminated }) => terminated)).toEqual([true, false])
  harness!.unmount(); harness = undefined
  expect(office.workers.map(({ terminated }) => terminated)).toEqual([true, true])
})
