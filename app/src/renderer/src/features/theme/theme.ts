import type { AppIconTheme } from '@shared/dotIcon'
import { layoutStorage } from '@/features/editor/panelLayout'

export const THEME_KEY = 'thebooth.theme.v1'
const THEMES = ['default', 'terminal-light', 'terminal-dark'] as const satisfies readonly AppIconTheme[]
export type Theme = typeof THEMES[number]

type StorageLike = ReturnType<typeof layoutStorage>
type ThemeRoot = Pick<HTMLElement, 'dataset' | 'classList'>

export function readTheme(storage: StorageLike = layoutStorage()): Theme {
  try { const saved = storage?.getItem(THEME_KEY); return THEMES.find((theme) => theme === saved) ?? 'default' } catch { return 'default' }
}

export function currentTheme(root: ThemeRoot = document.documentElement): Theme {
  if (root.dataset.theme !== 'terminal') return 'default'
  return root.classList.contains('dark') ? 'terminal-dark' : 'terminal-light'
}

export function applyTheme(theme: Theme, root: ThemeRoot = document.documentElement): void {
  if (theme === 'default') delete root.dataset.theme
  else root.dataset.theme = 'terminal'
  root.classList.toggle('dark', theme === 'terminal-dark')
}

export function chooseTheme(theme: Theme, storage: StorageLike = layoutStorage(), root: ThemeRoot = document.documentElement): void {
  applyTheme(theme, root)
  try { storage?.setItem(THEME_KEY, theme) } catch { /* 외부 제약: localStorage는 차단·용량 초과면 예외를 던진다. */ }
}
