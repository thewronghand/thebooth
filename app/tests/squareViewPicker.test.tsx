import { describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { UnstyledButton } from '@thewrong/ui'
import { SquareViewPicker } from '@/features/editor/SquareViewPicker'
import { SMALL_VIEWS, SQUARE_VIEWS, VIEW_NAMES } from '@/features/editor/visualizer'
import type { SquareView } from '@/lib/api'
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
async function drawn(view: SquareView, small: boolean, open: boolean) {
  const onChange = vi.fn<(view: SquareView) => void>(); const onToggle = vi.fn()
  const tree = await render(<SquareViewPicker place="왼쪽" view={view} small={small} look={LOOK} disabled={false} open={open} onToggle={onToggle} onChange={onChange} />)
  const tiles = elements(tree, (item) => typeof item.type === 'function' && item.type.name === 'Tile')
  const trigger = elements(tree, (item) => item.type === UnstyledButton)[0]
  return { onChange, onToggle, tiles, trigger }
}
async function render(node: ReactElement): Promise<ReactNode> { const harness = new HookHarness(() => (node.type as (props: unknown) => ReactNode)(node.props)); await harness.flush(); return harness.tree }

describe('네모 칸 비주얼라이저 목록', () => {
  it.each([['네모 칸', false, SQUARE_VIEWS], ['작은 칸', true, SMALL_VIEWS]] as const)('%s에 들어가는 그림과 Off를 빠짐없이 한 번씩 보이고, 골라도 접지 않는다', async (_name, small, views) => {
    const { onChange, onToggle, tiles, trigger } = await drawn('ring', small, true)
    expect(trigger.props['aria-expanded']).toBe(true)
    expect(tiles).toHaveLength(views.length)
    expect(tiles.map(({ props }) => props.view)).toEqual(expect.arrayContaining([...views]))
    expect(tiles[0].props.view).toBe('off')
    expect(tiles.filter(({ props }) => props.picked).map(({ props }) => props.view)).toEqual(['ring'])
    for (const view of ['berries', 'off'] as const) (tiles.find(({ props }) => props.view === view)?.props.onPick as (view: SquareView) => void)(view)
    expect(onChange.mock.calls).toEqual([['berries'], ['off']])
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('접혀 있으면 목록 없이 칸 버튼만 두고, 누르면 펼치기를 알린다', async () => {
    const { onToggle, tiles, trigger } = await drawn('off', true, false)
    expect([tiles, trigger.props['aria-expanded'], trigger.props['aria-controls']]).toEqual([[], false, undefined])
    ;(trigger.props.onClick as () => void)()
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it('모든 그림에 이름과 테마마다의 견본이 있다', () => {
    const names = SQUARE_VIEWS.map((view) => VIEW_NAMES[view])
    expect(new Set(names).size).toBe(names.length)
    const missing = SQUARE_VIEWS.filter((view) => view !== 'off').flatMap((view) => ['', '-dots', '-rpg'].map((suffix) => `${view}${suffix}.webp`)).filter((file) => !existsSync(resolve('src/renderer/src/assets/visualizer', file)))
    expect(missing).toEqual([])
  })
})
