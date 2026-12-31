import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { MediaSlot, SceneLayout, SlotMedia } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { screenFiles, withoutFilledViews, type SlotFiles } from '@/features/editor/slotMedia'
import { SlotMediaView } from '@/features/editor/SlotMediaView'
import { AddSlotFile, RemoveSlotFile } from '@/features/editor/SlotFileActions'
import { TrackerColorPicker } from '@/features/editor/TrackerColorPicker'
import { SWATCHES } from '@/features/editor/trackerColors'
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
const drawn = (files: SlotFiles, shown: SceneLayout | undefined = layout) => all(SlotMediaView({ api, songId: 'song', files, places: shown?.media, layout: shown?.name, playing: false }), (item) => item.props.style !== undefined)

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

it('정지 화면에서는 영상을 그 시각의 장면으로 옮기고, 옮긴 뒤 다시 그리게 한다', async () => {
  const events = new Map<string, () => void>()
  const player = { paused: true, duration: 4, currentTime: 0, readyState: 0, play: vi.fn(), pause: vi.fn(), load: vi.fn(), getAttribute: () => 'src', setAttribute: vi.fn(), removeAttribute: vi.fn(), addEventListener: (name: string, listener: () => void) => { events.set(name, listener) } }
  vi.stubGlobal('HTMLMediaElement', { HAVE_METADATA: 1 })
  const onSeeked = vi.fn()
  const [entry] = all(SlotMediaView({ api, songId: 'song', files: { third: VIDEO }, places: layout.media, layout: layout.name, playing: false, still: { at: 9.5, onSeeked } }), (item) => item.props.style !== undefined)
  const SlotVideo = entry.type as (props: object) => ReactNode
  harness = new HookHarness(() => {
    const tree = SlotVideo(entry.props)
    ;(findElement(tree, (item) => item.type === 'video')!.props.ref as { current: unknown }).current = player
    return tree
  })
  await harness.flush()
  expect(player.currentTime).toBe(0)
  events.get('loadedmetadata')!()
  expect(player.currentTime).toBe(1.5)
  events.get('seeked')!()
  expect(onSeeked).toHaveBeenCalledOnce()
  expect(player.play).not.toHaveBeenCalled()
})

it('파일이 든 칸은 비주얼라이저를 끈 것으로 보고 나머지는 그대로 두며, 가로는 가로에 넣은 파일을 트래커 칸의 배경으로만 쓴다', () => {
  const views = { square: 'radar', second: 'tracker', third: 'ring' } as const
  const shown = screenFiles('duo', { slot_media: { second: PHOTO, third: VIDEO, closeup: PHOTO }, landscape_media: { square: PHOTO } }, views)
  expect(shown).toEqual({ covers: { third: VIDEO, closeup: PHOTO }, backdrops: { second: PHOTO } })
  expect(withoutFilledViews(settings, shown.covers)).toEqual({ ...settings, thirdView: 'off' })
  for (const layout of ['tall', undefined] as const) expect(screenFiles(layout, { slot_media: { second: VIDEO, third: VIDEO }, landscape_media: { second: PHOTO, third: PHOTO } }, views)).toEqual({ covers: {}, backdrops: { second: PHOTO } })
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

it('트래커 칸은 파일이 있어도 트래커를 보이고, 넣고 빼는 버튼은 배경을 말하며, 색 고르기는 이 칸에만 있다', async () => {
  const onChange = vi.fn()
  harness = new HookHarness(() => VisualizerPicker({ label: '비주얼라이저', slots: { square: 'radar', wide: 'heat', second: 'tracker', third: 'tracker', fourth: 'ring' }, layout: 'duo', disabled: false, pick: useAreaPick('duo', true), media: { files: { third: VIDEO, fourth: VIDEO }, changing: null, onAdd: vi.fn(), onRemove: vi.fn() }, trackerColor: { colors: { second: 'red', third: 'auto' }, tone: 'dark', onChange }, onChange: vi.fn(), onSourcesChange: vi.fn() }))
  await harness.flush()
  const row = (slot: string) => all(harness!.tree, (item) => item.type === ViewPicker && item.props.view !== undefined).find((item) => item.props.place === slot)!.props
  const [backed, covered] = [row('위 첫째'), row('위 둘째')]
  expect([backed.view, backed.file, covered.file]).toEqual(['tracker', undefined, VIDEO])
  expect((backed.action as Element).props).toMatchObject({ behind: true, file: VIDEO })
  expect((covered.action as Element).props).toMatchObject({ behind: false })
  expect(RemoveSlotFile((backed.action as Element).props as unknown as Parameters<typeof RemoveSlotFile>[0])!.props).toMatchObject({ label: '배경 사진·영상 빼기', ariaLabel: '위 첫째 배경 사진·영상 빼기' })
  const inside = (props: Record<string, unknown>, type: unknown) => all(props.settings as ReactNode, (item) => item.type === type)
  const add = inside(backed, AddSlotFile)[0]
  expect(AddSlotFile(add.props as unknown as Parameters<typeof AddSlotFile>[0]).props).toMatchObject({ label: '배경 사진·영상 바꾸기' })
  expect(inside(covered, TrackerColorPicker)).toEqual([])
  const color = inside(backed, TrackerColorPicker)[0].props
  expect(color).toMatchObject({ place: '위 첫째', color: 'auto', backed: true, tone: 'dark' })
  ;(color.onChange as (color: string) => void)('pink')
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ second: 'red', third: 'pink' })
})

it('색 고르기는 견본을 누르면 그 색으로, 「직접 고르기」는 첫 견본으로 바꾸고, 배경이 없으면 「자동」을 잠근 채 테마 색으로 보인다', () => {
  const onChange = vi.fn()
  const shown = (color: 'auto' | 'teal' | undefined, backed: boolean) => {
    const tree = TrackerColorPicker({ place: '위 첫째', color, backed, tone: 'light', disabled: false, onChange })
    const control = all(tree, (item) => item.props.onValueChange !== undefined)[0].props as { value: string; options: { value: string; disabled: boolean }[]; onValueChange: (way: string) => void }
    return { control, swatches: all(tree, (item) => item.props['aria-pressed'] !== undefined) }
  }
  const { control, swatches } = shown('teal', false)
  expect(control.value).toBe('picked')
  expect(swatches.map(({ props }) => props['aria-label'])).toEqual(['빨강', '주황', '노랑', '초록', '청록', '파랑', '보라', '분홍'])
  expect(swatches.filter(({ props }) => props['aria-pressed']).map(({ props }) => props['aria-label'])).toEqual(['청록'])
  ;(swatches[0].props.onClick as () => void)()
  for (const way of ['theme', 'picked', 'auto']) control.onValueChange(way)
  expect(onChange.mock.calls).toEqual([['red'], [undefined], ['blue'], ['auto']])
  const auto = (backed: boolean) => { const { value, options } = shown('auto', backed).control; return [value, options.find((option) => option.value === 'auto')!.disabled] }
  expect([auto(true), auto(false), shown(undefined, true).control.value]).toEqual([['auto', false], ['theme', true], 'theme'])
})

it('밝기가 곡 중간에 바뀔 수 있으면 견본에 어두울 때와 밝을 때의 색을 함께 보인다', () => {
  const fill = (tone: 'dark' | 'auto') => (all(TrackerColorPicker({ place: '왼쪽', color: undefined, backed: false, tone, disabled: false, onChange: () => {} }), (item) => item.props['aria-pressed'] !== undefined)[5].props.style as { background: string }).background
  expect(fill('dark')).toBe(SWATCHES.blue.dark)
  expect(fill('auto')).toBe(`linear-gradient(135deg, ${SWATCHES.blue.dark} 50%, ${SWATCHES.blue.light} 50%)`)
})

it('가로에서는 트래커 칸에만 파일 버튼이 있고, 가려진 파일이 있어도 다른 그림의 칸은 그림만 보인다', async () => {
  harness = new HookHarness(() => VisualizerPicker({ label: '비주얼라이저', slots: { square: 'tracker', wide: 'heat', second: 'graph', third: 'ring', fourth: 'tracker' }, layout: 'collage', disabled: false, pick: useAreaPick('collage', true), media: { files: { square: VIDEO }, backdropsOnly: true, changing: null, onAdd: vi.fn(), onRemove: vi.fn() }, trackerColor: { colors: {}, tone: 'auto', onChange: vi.fn() }, onChange: vi.fn(), onSourcesChange: vi.fn() }))
  await harness.flush()
  const rows = all(harness.tree, (item) => item.type === ViewPicker && item.props.view !== undefined).map(({ props }) => props)
  expect(rows).toHaveLength(5)
  for (const row of rows) for (const type of [AddSlotFile, TrackerColorPicker]) expect(all(row.settings as ReactNode, (item) => item.type === type), String(row.place)).toHaveLength(row.view === 'tracker' ? 1 : 0)
})
