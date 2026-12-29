import { describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { Button, Modal, UnstyledButton } from '@thewrong/ui'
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
  return [...(match(item) ? [item] : []), ...elements(item.props.children as ReactNode, match), ...elements(item.props.footer as ReactNode, match)]
}

function opened(view: SquareView, small: boolean) {
  const onChange = vi.fn<(view: SquareView) => void>()
  const picker = new HookHarness(() => SquareViewPicker({ place: '왼쪽', view, small, look: { style: 'rpg', dots: false }, disabled: false, onChange }))
  const modal = () => elements(picker.tree, (item) => item.type === Modal)[0]
  const press = async (item: Element) => { (item.props.onClick as () => void)(); await picker.flush() }
  const tiles = () => elements(modal(), (item) => typeof item.type === 'function' && item.type.name === 'Tile')
  const button = (name: string) => elements(modal(), (item) => item.type === Button && item.props.children === name)[0]
  const trigger = () => elements(picker.tree, (item) => item.type === UnstyledButton && item.props['aria-haspopup'] === 'dialog')[0]
  return { picker, onChange, modal, press, tiles, button, trigger }
}

describe('네모 칸 비주얼라이저 고르기 창', () => {
  it.each([['네모 칸', false, SQUARE_VIEWS], ['작은 칸', true, SMALL_VIEWS]] as const)('%s에 들어가는 그림을 빠짐없이 한 번씩 보이고, 고르면 바꾸고 닫는다', async (_name, small, views) => {
    const { picker, onChange, modal, press, tiles, trigger } = opened('ring', small)
    await picker.flush()
    expect(modal().props.open).toBe(false)
    await press(trigger())
    expect(modal().props.open).toBe(true)
    expect(tiles().map(({ props }) => props.view)).toEqual(expect.arrayContaining(views.filter((view) => view !== 'off')))
    expect(tiles()).toHaveLength(views.length - 1)
    expect(tiles().filter(({ props }) => props.picked).map(({ props }) => props.view)).toEqual(['ring'])
    const berries = tiles().find(({ props }) => props.view === 'berries')
    ;(berries?.props.onPick as (view: SquareView) => void)('berries')
    await picker.flush()
    expect(onChange.mock.calls).toEqual([['berries']])
    expect(modal().props.open).toBe(false)
    picker.unmount()
  })

  it('끄기를 누르면 칸을 끄고, 이미 꺼진 칸에서는 누를 수 없다', async () => {
    const on = opened('keys', true)
    await on.picker.flush()
    await on.press(on.trigger())
    await on.press(on.button('끄기'))
    expect(on.onChange.mock.calls).toEqual([['off']])
    const off = opened('off', true)
    await off.picker.flush()
    await off.press(off.trigger())
    expect(off.button('끄기').props.disabled).toBe(true)
    await off.press(off.button('닫기'))
    expect([off.onChange.mock.calls, off.modal().props.open]).toEqual([[], false])
  })

  it('모든 그림에 이름과 테마마다의 견본이 있다', () => {
    const names = SQUARE_VIEWS.map((view) => VIEW_NAMES[view])
    expect(new Set(names).size).toBe(names.length)
    const missing = SQUARE_VIEWS.filter((view) => view !== 'off').flatMap((view) => ['', '-dots', '-rpg'].map((suffix) => `${view}${suffix}.webp`)).filter((file) => !existsSync(resolve('src/renderer/src/assets/visualizer', file)))
    expect(missing).toEqual([])
  })
})
