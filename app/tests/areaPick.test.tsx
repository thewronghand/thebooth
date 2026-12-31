import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { AnyLayout, PreviewAreas, SquareView, WideView } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { Slider } from '@thewrong/ui'
import { LyricScaleInput } from '@/features/editor/LyricScaleInput'
import { PickButtons } from '@/features/editor/PickButtons'
import { PickSection } from '@/features/editor/PickSection'
import { ViewPicker } from '@/features/editor/ViewPicker'
import type { ShownScene } from '@/features/editor/live/LiveVisualizer'
import { useAreaPick, type AreaPick } from '@/features/editor/useAreaPick'
import { VisualizerPicker } from '@/features/editor/VisualizerPicker'

let harness: HookHarness | undefined
let calm = false
beforeEach(() => { calm = false; vi.stubGlobal('window', { matchMedia: () => ({ matches: calm }) }) })
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

function all(node: ReactNode, match: (item: Element) => boolean): Element[] {
  const found: Element[] = []
  findElement(node, (item) => { if (match(item)) found.push(item); return false })
  return found
}

const NO_SLOTS: PreviewAreas['slots'] = { square: [0, 0, 0, 0], wide: [0, 0, 0, 0] }
const BOXES = { square: [640, 36, 960, 396], second: [960, 36, 1280, 396], wide: [0, 540, 1280, 720] }
const sceneOf = (layout: AnyLayout | undefined, square: SquareView, wide: WideView) => ({ data: { boxes: BOXES, layout: layout && { name: layout } }, views: { square, wide } }) as unknown as ShownScene
function buttons(props: Partial<Parameters<typeof PickButtons>[0]>): Element[] {
  return all(PickButtons({ scene: null, onPick: vi.fn(), ...props }) as ReactNode, (item) => typeof item.props.onClick === 'function')
}
const names = (found: Element[]) => found.map((item) => item.props['aria-label'])
const slotNames = (layout: AnyLayout | undefined, square: SquareView, wide: WideView) => names(buttons({ layout, scene: sceneOf(layout, square, wide) })).filter((name) => String(name).includes('비주얼라이저'))

it('배경, 가사, 비주얼라이저 순서로 서버가 준 자리에 놓고, 누르면 그 영역을 알린다', () => {
  const onPick = vi.fn()
  const areas: PreviewAreas = { lyrics: [320, 72, 640, 360], pictures: [[0, 0, 320, 180], [0, 180, 128, 720]], slots: NO_SLOTS }
  const found = buttons({ areas, layout: 'collage', scene: sceneOf('collage', 'graph', 'bars'), onPick })
  expect(names(found)).toEqual(['배경 고르기', '배경 고르기', '가사 고르기', '오른쪽 위 비주얼라이저 고르기', '오른쪽 아래 비주얼라이저 고르기', '가사 아래 비주얼라이저 고르기'])
  expect(found.slice(0, 4).map((item) => item.props.style)).toEqual([
    { left: '0%', top: '0%', width: '25%', height: '25%' }, { left: '0%', top: '25%', width: '10%', height: '75%' },
    { left: '25%', top: '10%', width: '25%', height: '40%' }, { left: '50%', top: '5%', width: '25%', height: '50%' }
  ])
  for (const item of found) (item.props.onClick as () => void)()
  expect(onPick.mock.calls).toEqual([['background'], ['background'], ['lyrics'], ['square'], ['second'], ['wide']])
})

it('비주얼라이저 장면이 없어도 배경과 가사를 누를 수 있고, 그림 칸이 없으면 배경 버튼을 만들지 않는다', () => {
  expect(names(buttons({ areas: { lyrics: [50, 72, 1230, 589], pictures: [[0, 0, 1280, 720]], slots: NO_SLOTS } }))).toEqual(['배경 고르기', '가사 고르기'])
  const upright = buttons({ areas: { lyrics: [0, 390, 720, 780], pictures: [], slots: NO_SLOTS }, layout: 'panel' })
  expect(names(upright)).toEqual(['가사 고르기'])
  expect(upright[0].props.style).toEqual({ left: '0%', top: '25%', width: '100%', height: '25%' })
})

it('자막 응답이 없으면 전체 배경만 화면 전체로 누를 수 있다', () => {
  const [whole, ...rest] = buttons({})
  expect([names([whole]), whole.props.style, rest]).toEqual([['배경 고르기'], { inset: 0 }, []])
  expect(buttons({ layout: 'tall' })).toEqual([])
})

it('나눈 레이아웃은 꺼 둔 칸도 누를 수 있고, 전체 배경은 켜진 칸만 누를 수 있다', () => {
  expect(slotNames('tall', 'off', 'off')).toHaveLength(3)
  expect(slotNames(undefined, 'graph', 'bars')).toEqual(['왼쪽 비주얼라이저 고르기', '아래 비주얼라이저 고르기'])
  expect(slotNames(undefined, 'off', 'bars')).toEqual(['아래 비주얼라이저 고르기'])
  expect(slotNames(undefined, 'graph', 'off')).toEqual(['왼쪽 비주얼라이저 고르기'])
})

it.each([
  ['cinema', ['가운데 왼쪽', '가운데 오른쪽', '맨 아래 왼쪽', '맨 아래 오른쪽', '가로로 긴 칸']],
  ['poster', ['위 첫째', '위 둘째', '위 셋째', '맨 아래 왼쪽', '맨 아래 가운데', '맨 아래 오른쪽', '가사 아래']],
  ['duo', ['위 첫째', '위 둘째', '가운데', '맨 아래 왼쪽', '맨 아래 오른쪽', '가사 아래']],
  ['twin', ['가사 위', '가사 아래', '맨 아래 왼쪽', '맨 아래 오른쪽', '맨 위']],
  ['pillar', ['위 둘째', '가운데 왼쪽', '가운데 오른쪽', '가사 위', '맨 위']]
] as const)('세로 %s의 칸은 화면에 놓인 자리로 부르고, 없는 칸의 버튼은 만들지 않는다', (layout, places) => {
  const box = [0, 0, 100, 100]
  const boxes = { square: box, wide: box, second: box, third: box, fourth: box, ...((layout === 'poster' || layout === 'duo') && { fifth: box }), ...(layout === 'poster' && { sixth: box }) }
  const scene = { ...sceneOf(layout, 'ridge', 'bars'), data: { boxes, layout: { name: layout } } } as unknown as ShownScene
  expect(names(buttons({ layout, scene })).filter((name) => String(name).includes('비주얼라이저'))).toEqual(places.map((place) => `${place} 비주얼라이저 고르기`))
})

it('사진이나 영상이 든 칸은 비주얼라이저 없이도 놓인 자리로 누르고, 둘째 그림을 누르면 배경을 고른다', () => {
  const box = [454, 94, 692, 290]
  const file = { filename: 'f', original_name: '바다.mov', kind: 'video' as const }
  const data = { boxes: { ...BOXES, third: box }, layout: { name: 'duo', media: { third: box, closeup: [372, 920, 692, 1200] } } }
  const scene = { data, views: { square: 'radar', wide: 'heat' } } as unknown as ShownScene
  const areas = { lyrics: [28, 458, 692, 658], pictures: [[28, 94, 430, 446], [372, 920, 692, 1200]], slots: { ...NO_SLOTS, third: box } } as PreviewAreas
  const onPick = vi.fn()
  const shown = buttons({ layout: 'duo', scene, areas, files: { third: file, closeup: file }, onPick })
  expect(names(shown).filter((name) => String(name).startsWith('위 첫째'))).toEqual(['위 첫째 칸 고르기'])
  ;(shown.find((item) => item.props['aria-label'] === '위 첫째 칸 고르기')!.props.onClick as () => void)()
  ;(shown[1].props.onClick as () => void)()
  expect(onPick.mock.calls).toEqual([['third'], ['background']])
})

describe('고른 영역', () => {
  const shown = { layout: 'tall' as AnyLayout | undefined, panel: true }
  let pick!: AreaPick
  const mounted = async () => {
    Object.assign(shown, { layout: 'tall', panel: true })
    harness = new HookHarness(() => { pick = useAreaPick(shown.layout, shown.panel); return null })
    await harness.flush()
  }
  const change = async (next: Partial<typeof shown>) => { Object.assign(shown, next); harness!.rerender(); await harness!.flush() }

  it.each(['background', 'lyrics', 'second'] as const)('%s를 누르면 그 영역 하나만 강조하고, 열려 있던 목록은 닫는다', async (area) => {
    await mounted()
    pick.open('square'); await harness!.flush()
    expect([pick.picked, pick.opened, pick.target]).toEqual(['square', 'square', null])
    pick.choose(area); await harness!.flush()
    expect([pick.picked, pick.opened, pick.target]).toEqual([area, null, { area }])
  })

  it.each([['레이아웃이 바뀌면', { layout: 'sheet' }], ['화면 방향이 바뀌면', { layout: 'panel' }], ['전체 배경으로 바뀌면', { layout: undefined }], ['「화면」 탭이 가려지면', { panel: false }]] as const)('%s 목록을 닫고 다시 열지 않는다', async (_name, next) => {
    await mounted()
    pick.open('square'); await harness!.flush()
    await change(next)
    expect(pick.opened).toBeNull()
    await change({ layout: 'tall', panel: true })
    expect(pick.opened).toBeNull()
  })

  it('없어진 칸의 강조는 지우고, 배경과 가사의 강조는 레이아웃이 바뀌어도 남긴다', async () => {
    await mounted()
    pick.choose('second'); await change({ layout: undefined })
    expect([pick.picked, pick.target]).toEqual([null, null])
    pick.choose('lyrics'); await change({ layout: 'tall' })
    expect(pick.picked).toBe('lyrics')
  })

  it('누른 묶음으로만 스크롤하고, 같은 곳을 다시 눌러도 스크롤한다', async () => {
    const scrolls: unknown[] = []
    harness = new HookHarness(() => {
      pick = useAreaPick('tall', true)
      const sections = (['background', 'lyrics'] as const).map((area) => PickSection({ area, pick, children: area }))
      for (const [index, item] of sections.entries()) (item.props as { ref: { current: unknown } }).ref.current = { scrollIntoView: (options: unknown) => { scrolls.push([index, options]) } }
      return sections
    })
    await harness.flush()
    const marked = () => all(harness!.tree, (item) => item.props['data-picked'] === true).map((item) => item.props.children)
    expect([marked(), scrolls]).toEqual([[], []])
    pick.choose('lyrics'); await harness.flush()
    expect([marked(), scrolls, pick.target]).toEqual([['lyrics'], [[1, { block: 'start', behavior: 'smooth' }]], null])
    calm = true
    pick.choose('lyrics'); await harness.flush()
    expect(scrolls.slice(1)).toEqual([[1, { block: 'start', behavior: 'auto' }]])
  })
})

it('칸마다 같은 부품으로 고르고, 연 칸의 목록만 펼치며, 고르면 그 칸만 바꾼다', async () => {
  const onChange = vi.fn()
  let pick!: AreaPick
  harness = new HookHarness(() => {
    pick = useAreaPick('tall', true)
    return VisualizerPicker({ label: '비주얼라이저', slots: { square: 'graph', wide: 'bars', second: 'trail' }, layout: 'tall', disabled: false, pick, onChange })
  })
  await harness.flush()
  const pickers = () => all(harness!.tree, (item) => item.type === ViewPicker)
  const opened = () => pickers().filter((item) => item.props.open).map((item) => item.props.place)
  expect(pickers().map((item) => item.props.place)).toEqual(['오른쪽 위', '오른쪽 아래', '가사 아래'])
  pick.choose('second'); await harness.flush()
  expect(opened()).toEqual([])
  ;(pickers()[2].props.onOpen as () => void)(); await harness.flush()
  expect([opened(), pick.picked]).toEqual([['가사 아래'], 'wide'])
  ;(pickers()[2].props.onChange as (view: WideView) => void)('heat'); await harness.flush()
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ square: 'graph', wide: 'heat', second: 'trail' }, 'wide')
  expect(opened()).toEqual(['가사 아래'])
  ;(pickers()[2].props.onClose as () => void)(); await harness.flush()
  expect([opened(), pick.picked]).toEqual([[], 'wide'])
})

it.each(['onPointerUp', 'onKeyUp', 'onBlur'])('가사 크기는 끄는 동안 값만 보이고, 손을 뗄 때(%s) 한 번 알린다', async (release) => {
  const onChange = vi.fn()
  harness = new HookHarness(() => LyricScaleInput({ value: 100, disabled: false, onChange }))
  await harness.flush()
  const slider = () => all(harness!.tree, (item) => item.type === Slider)[0].props
  for (const value of [105, 110, 120]) { (slider().onValueChange as (value: number) => void)(value); await harness.flush() }
  expect(slider().value).toBe(120)
  expect(onChange).not.toHaveBeenCalled()
  ;(slider()[release] as () => void)(); await harness.flush()
  ;(slider().onBlur as () => void)(); await harness.flush()
  expect(onChange).toHaveBeenCalledExactlyOnceWith(120)
})
