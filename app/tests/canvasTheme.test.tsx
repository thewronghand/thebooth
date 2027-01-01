import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { NoteCanvas } from '@/features/editor/NoteCanvas'
import { WaveCanvas } from '@/features/editor/WaveCanvas'
import { applyLook, type Look } from '@/features/theme/theme'

const root = { dataset: {} as DOMStringMap, classList: { toggle: () => false } } as unknown as HTMLElement
const show = (look: Look) => applyLook(look, root)
const LIGHT: Look = { theme: 'default', mode: 'light' }
let harness: HookHarness | undefined

beforeEach(() => {
  show(LIGHT)
  vi.stubGlobal('window', { devicePixelRatio: 1 })
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (name: string) => `${root.dataset.theme ?? 'default'}${name}` }))
})
afterEach(() => { harness?.unmount(); harness = undefined; show(LIGHT); vi.unstubAllGlobals() })

it.each<[string, () => ReactNode]>([
  ['파형', () => WaveCanvas({ wave: { duration: 10, points: 2, values: [[0, 0], [0, 0]] }, height: 24 })],
  ['음정 막대', () => NoteCanvas({ notes: [[1, 2, 60]], view: [0, 10] })]
])('%s는 테마를 바꾸면 다시 열지 않아도 그 테마의 색으로 그리고, 사라지면 그리지 않는다', async (_name, render) => {
  const colors = new Set<string>()
  const context = new Proxy({}, { get: () => () => {}, set: (_target, name, value: unknown) => { if (name === 'strokeStyle' || name === 'fillStyle') colors.add(String(value).split('--')[0]); return true } })
  const surface = { width: 1, height: 1, getBoundingClientRect: () => ({ width: 640, height: 40 }), getContext: () => context }
  harness = new HookHarness(() => {
    const tree = render()
    ;(findElement(tree, (item) => item.type === 'canvas')!.props.ref as { current: unknown }).current = surface
    return tree
  })
  await harness.flush()
  expect([...colors]).toEqual(['default'])
  colors.clear(); show({ theme: 'riso', mode: 'dark' })
  expect([...colors]).toEqual(['riso'])
  harness.unmount(); harness = undefined
  colors.clear(); show({ theme: 'jelly', mode: 'light' })
  expect([...colors]).toEqual([])
})
