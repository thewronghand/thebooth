import { readFileSync } from 'node:fs'
import { Radio } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyLook, currentLook, readLook, type Theme } from '@/features/theme/theme'
import { currentVisualizerStyle } from '@/features/theme/visualizerStyle'
import { PhoneModal } from '@/phone/PhoneModal'
import { ThemePicker } from '@/phone/ThemePicker'
import { findElement, HookHarness, type Element } from './hookHarness'

const back = vi.hoisted(() => ({ use: vi.fn() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/phone/useBackButton', () => ({ useBackButton: back.use }))

const stored = new Map<string, string>()
const classes = new Set<string>()
const root = { dataset: {} as DOMStringMap, classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name) } } }
let picker: HookHarness
const found = (match: (item: Element) => boolean): Element => { const item = findElement(picker.tree as ReactNode, match); if (!item) throw new Error('요소가 없습니다.'); return item }
const modal = () => found((item) => item.type === PhoneModal)
const choice = (theme: Theme) => found((item) => item.type === Radio.Item && item.props.value === theme)
const pick = async (theme: Theme): Promise<void> => { (choice(theme).props.onChange as () => void)(); await picker.flush() }

beforeEach(async () => {
  stored.clear(); classes.clear(); back.use.mockClear()
  vi.stubGlobal('document', { documentElement: root })
  vi.stubGlobal('window', { localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) } } })
  applyLook({ theme: 'default', mode: 'light' })
  picker = new HookHarness(() => ThemePicker()); await picker.flush()
})
afterEach(() => { picker.unmount(); vi.unstubAllGlobals() })

it('테마 버튼을 누르면 고르는 창이 열리고, 뒤로 가기로도 닫힌다', async () => {
  expect(modal().props.isOpen).toBe(false)
  ;(found((item) => item.props.label === '테마' && item.props.icon === 'theme').props.onClick as () => void)(); await picker.flush()
  expect(modal().props.isOpen).toBe(true)
  const [open, close] = back.use.mock.lastCall as [boolean, () => void]
  expect(open).toBe(true)
  close(); await picker.flush()
  expect(modal().props.isOpen).toBe(false)
})

it.each([
  ['terminal', 'dark', 'terminal-dark', 'dots'],
  ['rpg', 'dark', 'rpg-dark', 'rpg'],
  ['default', 'light', 'default', 'smooth']
] as const)('%s 테마를 고르면 바로 %s로 바뀌고 저장되며, 비주얼라이저도 따라간다', async (theme, mode, name, style) => {
  await pick(theme)
  expect(currentLook()).toEqual({ theme, mode })
  expect([root.dataset.theme, classes.has('dark')]).toEqual([theme === 'default' ? undefined : theme, mode === 'dark'])
  expect(readLook()).toEqual({ theme, mode })
  expect([...stored.values()]).toEqual([name])
  expect(choice(theme).props.checked).toBe(true)
  expect(currentVisualizerStyle()).toBe(style)
})

it('저장된 TUI로 켜지면 TUI가 골라져 있다', async () => {
  applyLook({ theme: 'terminal', mode: 'dark' }); await picker.flush()
  expect((['default', 'terminal', 'rpg'] as const).map((theme) => choice(theme).props.checked)).toEqual([false, true, false])
})

it('폰 앱은 화면을 그리기 전에 저장된 테마를 적용한다', () => {
  const main = readFileSync('src/renderer/src/phone/main.tsx', 'utf8')
  expect(main).toContain("import '@/themes.css'")
  expect(main.indexOf('applyLook(readLook())')).toBeGreaterThan(0)
  expect(main.indexOf('applyLook(readLook())')).toBeLessThan(main.indexOf('createRoot(root,'))
})
