import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HookHarness, type Element } from './hookHarness'

const theme = vi.hoisted(() => ({ now: 'default', choose: vi.fn((next: string) => { theme.now = next }) }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/features/theme/theme', () => ({ currentTheme: () => theme.now, chooseTheme: theme.choose }))
import { ThemeToggle } from '@/phone/ThemeToggle'

let toggle: HookHarness
const button = () => toggle.tree as Element
const press = async (): Promise<void> => { (button().props.onClick as () => void)(); await toggle.flush() }
const open = async (): Promise<void> => { toggle = new HookHarness(() => ThemeToggle()); await toggle.flush() }

beforeEach(() => { vi.clearAllMocks(); theme.now = 'default' })
afterEach(() => toggle.unmount())

it('폰의 테마 버튼은 기본과 어두운 TUI를 오간다', async () => {
  await open(); expect(button().props.pressed).toBe(false)
  await press(); expect(theme.choose).toHaveBeenLastCalledWith('terminal-dark'); expect(button().props.pressed).toBe(true)
  await press(); expect(theme.choose).toHaveBeenLastCalledWith('default'); expect(button().props.pressed).toBe(false)
})

it('저장된 TUI로 켜지면 버튼이 켜져 있다', async () => {
  theme.now = 'terminal-dark'
  await open(); expect(button().props.pressed).toBe(true)
})

it('폰 앱은 화면을 그리기 전에 저장된 테마를 적용한다', () => {
  const main = readFileSync('src/renderer/src/phone/main.tsx', 'utf8')
  expect(main).toContain("import '@/terminal.css'")
  expect(main.indexOf('applyTheme(readTheme())')).toBeGreaterThan(0)
  expect(main.indexOf('applyTheme(readTheme())')).toBeLessThan(main.indexOf('createRoot(root)'))
})
