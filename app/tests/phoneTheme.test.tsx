import { readFileSync } from 'node:fs'
import type { ReactNode } from 'react'
import { preprocessCSS, resolveConfig } from 'vite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ThemeGrid } from '@/features/theme/ThemeGrid'
import { applyLook, currentLook, readLook, THEMES, type Mode, type Theme } from '@/features/theme/theme'
import { visualizerStyle } from '@/features/theme/visualizerStyle'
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
const grid = () => found((item) => item.type === ThemeGrid).props as { value: Theme; mode: Record<Theme, Mode>; onPick: (theme: Theme) => void }
const pick = async (theme: Theme): Promise<void> => { grid().onPick(theme); await picker.flush() }

beforeEach(async () => {
  stored.clear(); classes.clear(); back.use.mockClear()
  vi.stubGlobal('document', { documentElement: root })
  vi.stubGlobal('window', { localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) } } })
  applyLook({ theme: 'default', mode: 'light' })
  picker = new HookHarness(() => ThemePicker()); await picker.flush()
})
afterEach(() => { picker.unmount(); vi.unstubAllGlobals() })

it('테마 버튼을 누르면 고르는 창이 열리고, 뒤로 가기로도 닫힌다', async () => {
  expect(modal().props.open).toBe(false)
  ;(found((item) => item.props.label === '테마' && item.props.icon === 'theme').props.onClick as () => void)(); await picker.flush()
  expect(modal().props.open).toBe(true)
  const [open, close] = back.use.mock.lastCall as [boolean, () => void]
  expect(open).toBe(true)
  close(); await picker.flush()
  expect(modal().props.open).toBe(false)
})

it.each([
  ['terminal', 'dark', 'terminal-dark', 'dots'],
  ['rpg', 'dark', 'rpg-dark', 'rpg'],
  ['synth', 'dark', 'synth-dark', 'synth'],
  ['dither', 'dark', 'dither-dark', 'dither'],
  ['akira', 'dark', 'akira-dark', 'akira'],
  ['jelly', 'dark', 'jelly-dark', 'jelly'],
  ['riso', 'dark', 'riso-dark', 'riso'],
  ['default', 'light', 'default', 'smooth']
] as const)('%s 테마를 고르면 바로 %s로 바뀌고 저장되며, 비주얼라이저도 따라간다', async (theme, mode, name, style) => {
  await pick(theme)
  expect(currentLook()).toEqual({ theme, mode })
  expect([root.dataset.theme, classes.has('dark')]).toEqual([theme === 'default' ? undefined : theme, mode === 'dark'])
  expect(readLook()).toEqual({ theme, mode })
  expect([...stored.values()]).toEqual([name])
  expect(grid().value).toBe(theme)
  expect(visualizerStyle()).toBe(style)
})

it('저장된 TUI로 켜지면 TUI가 골라져 있다', async () => {
  applyLook({ theme: 'terminal', mode: 'dark' }); await picker.flush()
  expect(grid().value).toBe('terminal')
})

it('썸네일은 그 테마를 골랐을 때 켜질 밝기로 보인다', async () => {
  const { mode } = grid()
  for (const { value } of THEMES) { await pick(value); expect(currentLook()).toEqual({ theme: value, mode: mode[value] }) }
  expect(THEMES.filter(({ value }) => mode[value] === 'light').map(({ value }) => value)).toEqual(['default'])
})

it.each(['synth', 'neon-dark', 'akira-dim', ''])('모르는 저장 값 「%s」이면 기본으로 켜진다', (name) => {
  stored.set('thebooth.theme.v1', name)
  expect(readLook()).toEqual({ theme: 'default', mode: 'light' })
})

it('폰 화면에는 여덟 테마의 CSS와 화면 바탕이 모두 있다', () => {
  const themes = readFileSync('src/renderer/src/themes.css', 'utf8')
  const phone = readFileSync('src/renderer/src/phone/phone.css', 'utf8')
  const grounds = [...phone.matchAll(/([^{}]*) body \{/g)].map(([, selector]) => selector).join()
  for (const { value } of THEMES.filter(({ value }) => value !== 'default')) {
    expect(themes).toContain(`'./${value}.css'`)
    expect(grounds).toContain(`[data-theme='${value}']`)
  }
})

it('테마 글꼴의 라이선스를 폰의 오픈소스 라이선스 목록에 넣는다', () => {
  const script = readFileSync('scripts/prepare-phone-assets.mjs', 'utf8')
  for (const font of ['d2coding', 'neodgm', 'dotgothic16', 'pretendard', 'archivo', 'synth-display', 'akira-wide']) expect(script).toContain(`'licenses/${font}/LICENSE'`)
})

it('폰 앱은 화면을 그리기 전에 저장된 테마를 적용한다', () => {
  const main = readFileSync('src/renderer/src/phone/main.tsx', 'utf8')
  expect(main).toContain("import '@/themes.css'")
  expect(main.indexOf('applyLook(readLook())')).toBeGreaterThan(0)
  expect(main.indexOf('applyLook(readLook())')).toBeLessThan(main.indexOf('createRoot(root,'))
})

const phoneCss = async (css: string) => (await preprocessCSS(css, 'sample.css', await resolveConfig({ configFile: 'vite.phone.config.ts', logLevel: 'silent' }, 'build'))).code

it('폰에서는 새 다섯 테마에서만 hover 모양을 모두 꺼, 누르고 뗀 버튼에 남지 않게 한다', async () => {
  const off = `:hover:not(:where(${['synth', 'dither', 'akira', 'jelly', 'riso'].map((theme) => `[data-theme="${theme}"] *`).join(', ')}))`
  const source = (hover: string) => `.a:is(${hover}, :active) { color: red } @media (hover: hover) { .b${hover} { color: red } } .sm\\:hover\\:c { color: red } .d::-webkit-scrollbar-thumb:hover { color: red } .e::-webkit-scrollbar-thumb:vertical:hover { color: red }`
  expect((await phoneCss(source(':hover'))).replace(/\s+/g, ' ')).toBe(source(off))
})

it('아키라의 꺼진 흰 주 버튼은 켜진 것과 다른 색이다', () => {
  expect(readFileSync('src/renderer/src/phone/phone.css', 'utf8')).toMatch(/\[data-theme='akira'\] \.stage \.icon-only\.bg-white:disabled \{\s*background: color-mix/)
})
