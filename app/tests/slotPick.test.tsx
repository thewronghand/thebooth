import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { AnyLayout, SquareView, WideView } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { Slider } from '@thewrong/ui'
import { LyricScaleInput } from '@/features/editor/LyricScaleInput'
import { SlotButtons } from '@/features/editor/SlotButtons'
import { SquareViewPicker } from '@/features/editor/SquareViewPicker'
import type { ShownScene } from '@/features/editor/live/LiveVisualizer'
import { useSlotPick, type SlotPick } from '@/features/editor/useSlotPick'
import { VisualizerPicker } from '@/features/editor/VisualizerPicker'

let harness: HookHarness | undefined
let calm = false
beforeEach(() => { calm = false; vi.stubGlobal('window', { matchMedia: () => ({ matches: calm }) }); vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }) })
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

function all(node: ReactNode, match: (item: Element) => boolean): Element[] {
  const found: Element[] = []
  findElement(node, (item) => { if (match(item)) found.push(item); return false })
  return found
}

const BOXES = { square: [640, 36, 960, 396], second: [960, 36, 1280, 396], wide: [0, 540, 1280, 720] }
function buttons(layout: AnyLayout | undefined, square: SquareView, wide: WideView, onPick = vi.fn()): Element[] {
  const scene = { data: { boxes: BOXES, layout: layout && { name: layout } }, views: { square, wide } } as unknown as ShownScene
  return all(SlotButtons({ scene, onPick }) as ReactNode, (item) => typeof item.props.onClick === 'function')
}
const names = (found: Element[]) => found.map((item) => item.props['aria-label'])

it('칸 버튼은 서버가 준 자리에 자리 이름으로 놓고, 누르면 그 칸을 알린다', () => {
  const onPick = vi.fn()
  const found = buttons('tall', 'graph', 'bars', onPick)
  expect(names(found)).toEqual(['오른쪽 위 비주얼라이저 고르기', '오른쪽 아래 비주얼라이저 고르기', '가사 아래 비주얼라이저 고르기'])
  expect(found[0].props.style).toEqual({ left: '50%', top: '5%', width: '25%', height: '50%' })
  for (const item of found) (item.props.onClick as () => void)()
  expect(onPick.mock.calls).toEqual([['square'], ['second'], ['wide']])
})

it('나눈 레이아웃은 꺼 둔 칸도 누를 수 있고, 전체 배경은 켜진 칸만 누를 수 있다', () => {
  expect(names(buttons('tall', 'off', 'off'))).toHaveLength(3)
  expect(names(buttons(undefined, 'graph', 'bars'))).toEqual(['왼쪽 비주얼라이저 고르기', '아래 비주얼라이저 고르기'])
  expect(names(buttons(undefined, 'off', 'bars'))).toEqual(['아래 비주얼라이저 고르기'])
  expect(names(buttons(undefined, 'graph', 'off'))).toEqual(['왼쪽 비주얼라이저 고르기'])
})

it('고른 칸만 펼쳐 강조하고 스크롤하며, 같은 칸을 다시 골라도 스크롤하고, 목록에서 골라도 접지 않는다', async () => {
  const scrolls: [string, unknown][] = []
  const onChange = vi.fn()
  let pick!: SlotPick
  const shown = { layout: 'tall' as AnyLayout | undefined }
  harness = new HookHarness(() => {
    pick = useSlotPick(shown.layout)
    const tree = VisualizerPicker({ label: '비주얼라이저', slots: { square: 'graph', wide: 'bars', second: 'trail' }, layout: shown.layout, disabled: false, pick, onChange })
    for (const item of all(tree, ({ props }) => 'data-picked' in props)) (item.props.ref as (item: object) => void)({ scrollIntoView: (options: unknown) => { scrolls.push([String(item.key), options]) } })
    return tree
  })
  await harness.flush()
  const opened = () => all(harness!.tree, (item) => item.type === SquareViewPicker).filter((item) => item.props.open).map((item) => item.props.place)
  const marked = () => all(harness!.tree, (item) => item.props['data-picked'] === true).map((item) => item.key)
  expect([opened(), marked(), scrolls]).toEqual([[], [], []])
  pick.choose('second'); await harness.flush()
  expect([opened(), marked()]).toEqual([['오른쪽 아래'], ['second']])
  expect(scrolls).toEqual([['second', { block: 'start', behavior: 'smooth' }]])
  const list = all(harness.tree, (item) => item.type === SquareViewPicker).find((item) => item.props.open)!
  ;(list.props.onChange as (view: SquareView) => void)('ring'); await harness.flush()
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ square: 'graph', wide: 'bars', second: 'ring' })
  expect(opened()).toEqual(['오른쪽 아래'])
  calm = true
  pick.choose('second'); await harness.flush()
  expect(scrolls.slice(1)).toEqual([['second', { block: 'start', behavior: 'auto' }]])
  pick.choose('wide'); await harness.flush()
  expect([opened(), marked(), scrolls.length]).toEqual([[], ['wide'], 3])
  pick.toggle('square'); await harness.flush()
  expect([opened(), scrolls.length]).toEqual([['오른쪽 위'], 3])
  pick.toggle('square'); await harness.flush()
  expect(opened()).toEqual([])
  pick.choose('second'); await harness.flush()
  shown.layout = undefined; harness.rerender(); await harness.flush()
  expect([opened(), marked()]).toEqual([[], []])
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
