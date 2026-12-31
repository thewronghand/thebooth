import { describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { Popover, UnstyledButton } from '@thewrong/ui'
import type { AreaPick } from '@/features/editor/useAreaPick'
import { ViewPicker } from '@/features/editor/ViewPicker'
import { SMALL_VIEWS, SQUARE_VIEWS, VIEW_NAMES, WIDE_GROUPS, WIDE_VIEWS, viewGroups, type ViewGroup } from '@/features/editor/visualizer'
import { VisualizerPicker } from '@/features/editor/VisualizerPicker'
import { applyLook } from '@/features/theme/theme'
import type { SquareView, WideView } from '@/lib/api'
import { HookHarness } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode, match: (item: Element) => boolean): Element[] {
  if (Array.isArray(node)) return node.flatMap((child: ReactNode) => elements(child, match))
  if (!isValidElement(node)) return []
  const item = node as Element
  return [...(match(item) ? [item] : []), ...elements(item.props.children as ReactNode, match)]
}

const LOOK = { style: 'rpg', dots: false } as const
async function render(node: ReactElement): Promise<ReactNode> { const harness = new HookHarness(() => (node.type as (props: unknown) => ReactNode)(node.props)); await harness.flush(); return harness.tree }
async function drawn<View extends SquareView | WideView>(view: View, groups: readonly ViewGroup<View>[], wide = false) {
  const onChange = vi.fn<(view: View) => void>(); const onOpen = vi.fn(); const onClose = vi.fn()
  const popover = elements(await render(<ViewPicker place="왼쪽" view={view} groups={groups} wide={wide} look={LOOK} disabled={false} open={false} onOpen={onOpen} onClose={onClose} onChange={onChange} />), (item) => item.type === Popover)[0]
  return { onChange, onOpen, onClose, popover, trigger: popover.props.trigger as Element, tiles: elements(popover.props.content as ReactNode, (item) => typeof item.type === 'function' && item.type.name === 'Tile') }
}

describe('비주얼라이저 목록', () => {
  it.each([['네모 칸', viewGroups(false), SQUARE_VIEWS, 'berries'], ['작은 칸', viewGroups(true), SMALL_VIEWS, 'berries'], ['긴 칸', WIDE_GROUPS, WIDE_VIEWS, 'heat']] as const)('%s에 들어가는 그림과 Off를 빠짐없이 한 번씩 보이고, 골라도 닫지 않는다', async (_name, groups, views, other) => {
    const chosen = views.at(-1)!
    const { onChange, onOpen, onClose, tiles, trigger } = await drawn<SquareView | WideView>(chosen, groups, groups === WIDE_GROUPS)
    expect(trigger.type).toBe(UnstyledButton)
    expect(trigger.props['aria-label']).toBe(`왼쪽 비주얼라이저 고르기, 지금 ${VIEW_NAMES[chosen]}`)
    expect(tiles).toHaveLength(views.length)
    expect(tiles.map(({ props }) => props.view)).toEqual(expect.arrayContaining([...views]))
    expect(tiles[0].props.view).toBe('off')
    expect(tiles.filter(({ props }) => props.picked).map(({ props }) => props.view)).toEqual([chosen])
    for (const view of [other, 'off'] as const) (tiles.find(({ props }) => props.view === view)?.props.onPick as () => void)()
    expect(onChange.mock.calls).toEqual([[other], ['off']])
    expect([onOpen, onClose].map((call) => call.mock.calls.length)).toEqual([0, 0])
  })

  it('기본이 아닌 소리는 버튼의 이름 옆에 보이고 읽힌다', async () => {
    const popover = elements(await render(<ViewPicker place="왼쪽" view="wave" groups={viewGroups(true)} note="보컬" look={LOOK} disabled={false} open={false} onOpen={() => {}} onClose={() => {}} onChange={() => {}} />), (item) => item.type === Popover)[0]
    const trigger = popover.props.trigger as Element
    expect(trigger.props['aria-label']).toBe('왼쪽 비주얼라이저 고르기, 지금 Waveform, 보컬')
    expect(elements(trigger, (item) => item.props.children === '보컬')).toHaveLength(1)
  })

  it('팝오버가 여닫힘을 알리면 그대로 전한다', async () => {
    const { onOpen, onClose, popover } = await drawn('off', viewGroups(true))
    const change = popover.props.onOpenChange as (open: boolean) => void
    change(true)
    expect([onOpen, onClose].map((call) => call.mock.calls.length)).toEqual([1, 0])
    change(false)
    expect([onOpen, onClose].map((call) => call.mock.calls.length)).toEqual([1, 1])
  })

  it('모든 그림에 이름과 테마마다의 견본이 있다', () => {
    const names = SQUARE_VIEWS.map((view) => VIEW_NAMES[view])
    expect(new Set(names).size).toBe(names.length)
    const missing = SQUARE_VIEWS.filter((view) => view !== 'off').flatMap((view) => ['', '-dots', '-rpg'].map((suffix) => `${view}${suffix}.webp`)).filter((file) => !existsSync(resolve('src/renderer/src/assets/visualizer', file)))
    expect(missing).toEqual([])
  })
})

it('이미 떠 있는 견본 그림도 테마를 바꾸면 바로 바뀐다', async () => {
  const root = { dataset: {}, classList: { toggle: () => false } } as unknown as HTMLElement
  const pick: AreaPick = { picked: null, opened: null, target: null, reached: () => {}, choose: () => {}, open: () => {}, close: () => {} }
  const picker = new HookHarness(() => VisualizerPicker({ label: '비주얼라이저', slots: { square: 'off', wide: 'off' }, disabled: false, pick, onChange: () => {} }))
  await picker.flush()
  const styles = () => elements(picker.tree, (item) => item.type === ViewPicker).map((item) => (item.props.look as { style: string }).style)
  expect(styles()).toEqual(['smooth', 'smooth'])
  applyLook({ theme: 'rpg', mode: 'dark' }, root); await picker.flush()
  expect(styles()).toEqual(['rpg', 'rpg'])
  applyLook({ theme: 'default', mode: 'light' }, root)
  picker.unmount()
})
