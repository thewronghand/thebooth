import { afterEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { Tooltip } from '@thewrong/ui'
import { HookHarness } from './hookHarness'
import { VisualizerPicker } from '@/features/editor/VisualizerPicker'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode, match: (item: Element) => boolean): Element[] {
  if (Array.isArray(node)) return node.flatMap((child: ReactNode) => elements(child, match))
  if (!isValidElement(node)) return []
  const item = node as Element
  return [...(match(item) ? [item] : []), ...elements(item.props.children as ReactNode, match)]
}

afterEach(() => { vi.unstubAllGlobals() })

describe('비주얼라이저 이름 툴팁', () => {
  it.each([[120, 80, true], [80, 80, false]] as const)('이름이 잘렸는지는 포커스·호버 전에 미리 재 둔다 (전체 %i, 보이는 폭 %i)', async (scrollWidth, clientWidth, clipped) => {
    const disconnect = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly changed: () => void) {}
      observe(): void { this.changed() }
      disconnect = disconnect
    })
    const picker = new HookHarness(() => VisualizerPicker({ label: '비주얼라이저', square: 'off', wide: 'off', style: 'smooth', disabled: false, onSquare: () => {}, onWide: () => {}, onStyle: () => {} }))
    await picker.flush()
    const tips = elements(picker.tree, (item) => typeof item.type === 'function' && item.type.name === 'ClippedNameTip')
    expect(tips).toHaveLength(8)
    for (const tip of tips) {
      const render = tip.type as (props: Record<string, unknown>) => ReactNode
      const harness = new HookHarness(() => render(tip.props))
      await harness.flush()
      const tooltip = () => elements(harness.tree, (item) => item.type === Tooltip)[0]
      expect(tooltip().props.content).toBeNull()
      const watched = elements(tooltip().props.children as ReactNode, (item) => typeof item.props.ref === 'function')[0]
      const release = (watched.props.ref as (item: object | null) => (() => void) | undefined)({ querySelector: () => ({ scrollWidth, clientWidth }) })
      await harness.flush()
      expect(tooltip().props.content).toBe(clipped ? tip.props.name : null)
      release?.()
      harness.unmount()
    }
    expect(disconnect).toHaveBeenCalledTimes(8)
    picker.unmount()
  })
})
