import { layoutStorage } from '@/features/editor/panelLayout'

export const THEME_KEY = 'thebooth.theme.v1'
export type Theme = 'default' | 'terminal'

type StorageLike = ReturnType<typeof layoutStorage>
type ThemeRoot = Pick<HTMLElement, 'dataset' | 'classList'>

export function readTheme(storage: StorageLike = layoutStorage()): Theme {
  try { return storage?.getItem(THEME_KEY) === 'terminal' ? 'terminal' : 'default' } catch { return 'default' }
}

export function currentTheme(root: ThemeRoot = document.documentElement): Theme {
  return root.dataset.theme === 'terminal' ? 'terminal' : 'default'
}

export function applyTheme(theme: Theme, root: ThemeRoot = document.documentElement): void {
  if (theme === 'terminal') root.dataset.theme = theme
  else delete root.dataset.theme
  root.classList.toggle('dark', theme === 'terminal')
}

export function chooseTheme(theme: Theme, storage: StorageLike = layoutStorage(), root: ThemeRoot = document.documentElement): void {
  applyTheme(theme, root)
  try { storage?.setItem(THEME_KEY, theme) } catch { /* 외부 제약: localStorage는 차단·용량 초과면 예외를 던진다. */ }
}
