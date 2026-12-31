import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { MediaSlot, SceneLayout, SlotMedia } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { slotFiles, withoutFilledViews, type SlotFiles } from '@/features/editor/slotMedia'
import { SlotMediaView } from '@/features/editor/SlotMediaView'
import { RemoveSlotFile } from '@/features/editor/SlotFileActions'
import { useAreaPick } from '@/features/editor/useAreaPick'
import { ViewPicker } from '@/features/editor/ViewPicker'
import { VisualizerPicker } from '@/features/editor/VisualizerPicker'
import type { MonitorSettings } from '@/features/editor/monitorSettings'

const PHOTO: SlotMedia = { filename: 'slot-second-1.png', original_name: '바다.png', kind: 'image' }
const VIDEO: SlotMedia = { filename: 'slot-third-1.mp4', original_name: '파도.mov', kind: 'video' }
const layout = { name: 'duo', media: { second: [372, 1220, 692, 1420], third: [454, 94, 692, 290] } } as unknown as SceneLayout
const api = { slotMediaUrl: (id: string, slot: MediaSlot, filename: string) => `${id}/${slot}/${filename}` }
const settings = { squareView: 'radar', secondView: 'graph', thirdView: 'ring' } as unknown as MonitorSettings
let harness: HookHarness | undefined
let hidden = false
const listeners = new Set<() => void>()

beforeEach(() => {
  hidden = false; listeners.clear()
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), addEventListener: () => {}, removeEventListener: () => {} })
  vi.stubGlobal('document', { get hidden() { return hidden }, addEventListener: (_: string, listener: () => void) => listeners.add(listener), removeEventListener: (_: string, listener: () => void) => listeners.delete(listener) })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

function all(node: ReactNode, match: (item: Element) => boolean): Element[] {
  const found: Element[] = []
  findElement(node, (item) => { if (match(item)) found.push(item); return false })
  return found
}
const drawn = (files: SlotFiles, shown: SceneLayout | undefined = layout) => all(SlotMediaView({ api, songId: 'song', files, layout: shown, playing: false }), (item) => item.props.style !== undefined)

it('이 레이아웃에 자리가 있는 칸만 그 자리에 가득 채워 그린다', () => {
  const [photo, video, ...rest] = drawn({ second: PHOTO, third: VIDEO, sixth: PHOTO })
  expect(rest).toEqual([])
  expect(photo.props).toMatchObject({ src: 'song/second/slot-second-1.png', alt: '', style: { left: `${372 / 720 * 100}%` } })
  expect(String(photo.props.className)).toContain('object-cover')
  expect(video.props).toMatchObject({ url: 'song/third/slot-third-1.mp4', style: { left: `${454 / 720 * 100}%` } })
  expect(drawn({ second: PHOTO }, { ...layout, media: undefined })).toEqual([])
})

it('영상은 소리 없이 되풀이하고, 노래를 따라 틀고 멈추며, 화면이 숨으면 멈추고, 사라지면 재생기를 비운다', async () => {
  const [entry] = drawn({ third: VIDEO })
  const player = {
    paused: true, src: null as string | null,
    play: vi.fn(async () => { player.paused = false }), pause: vi.fn(() => { player.paused = true }), load: vi.fn(),
    getAttribute: () => player.src, setAttribute: (_: string, value: string) => { player.src = value }, removeAttribute: () => { player.src = null }
  }
  let playing = false
  const SlotVideo = entry.type as (props: object) => ReactNode
  harness = new HookHarness(() => {
    const tree = SlotVideo({ ...entry.props, playing })
    ;(findElement(tree, (item) => item.type === 'video')!.props.ref as { current: unknown }).current = player
    return tree
  })
  await harness.flush()
  expect(findElement(harness.tree, (item) => item.type === 'video')!.props).toMatchObject({ muted: true, loop: true, playsInline: true })
  expect([player.paused, player.play.mock.calls.length]).toEqual([true, 0])
  const turn = async (next: boolean) => { playing = next; harness!.rerender(); await harness!.flush() }
  const hide = (next: boolean) => { hidden = next; for (const listener of listeners) listener() }
  await turn(true); expect(player.paused).toBe(false)
  hide(true); expect(player.paused).toBe(true)
  hide(false); expect(player.paused).toBe(false)
  await turn(false); expect(player.paused).toBe(true)
  hide(false); expect(player.paused).toBe(true)
  await turn(true)
  harness.unmount(); harness = undefined
  expect([player.paused, player.src, player.load.mock.calls.length, listeners.size]).toEqual([true, null, 1, 0])
})

it('파일이 든 칸은 비주얼라이저를 끈 것으로 보고 나머지는 그대로 두며, 가로에서는 파일을 보지 않는다', () => {
  expect(withoutFilledViews(settings, slotFiles('duo', { third: VIDEO, closeup: PHOTO }))).toEqual({ ...settings, thirdView: 'off' })
  expect(withoutFilledViews(settings, slotFiles('tall', { third: VIDEO }))).toBe(settings)
})

it('칸 줄은 파일의 원래 이름과 빼는 버튼을 보이고, 바꾸는 동안에는 진행을 알린다', async () => {
  const onRemove = vi.fn()
  let changing: MediaSlot | null = null
  harness = new HookHarness(() => VisualizerPicker({ label: '비주얼라이저', slots: { square: 'radar', wide: 'heat', third: 'ring' }, layout: 'duo', disabled: false, pick: useAreaPick('duo', true), media: { files: { third: VIDEO }, changing, onAdd: vi.fn(), onRemove }, onChange: vi.fn() }))
  await harness.flush()
  const row = () => all(harness!.tree, (item) => item.type === ViewPicker && item.props.place === '위 첫째')[0].props as unknown as Parameters<typeof ViewPicker>[0]
  expect(row()).toMatchObject({ file: VIDEO, changing: false })
  const remove = row().action as Element
  expect(remove.type).toBe(RemoveSlotFile)
  ;(remove.props.onClick as () => void)()
  expect(onRemove).toHaveBeenCalledExactlyOnceWith('third')
  const trigger = (props: Parameters<typeof ViewPicker>[0]) => {
    let label = ''
    const picker = new HookHarness(() => { const tree = ViewPicker(props); findElement(tree, (item) => { const button = item.props.trigger as Element | undefined; if (button) label = String(button.props['aria-label']); return false }); return tree })
    return picker.flush().then(() => { picker.unmount(); return label })
  }
  expect(await trigger(row())).toContain('지금 파도.mov')
  changing = 'third'; harness.rerender(); await harness.flush()
  expect(await trigger(row())).toContain('바꾸는 중')
})
