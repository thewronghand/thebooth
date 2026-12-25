import { layoutStorage } from '@/features/editor/panelLayout'

export const THEME_KEY = 'thebooth.theme.v1'
export type Theme = 'default' | 'terminal' | 'rpg'
export type Mode = 'light' | 'dark'
export const THEMES: readonly { value: Theme; label: string }[] = [{ value: 'default', label: '기본' }, { value: 'terminal', label: 'TUI' }, { value: 'rpg', label: 'RPG' }]
export interface Look { theme: Theme; mode: Mode }

const LOOKS = {
  default: { theme: 'default', mode: 'light' },
  'default-dark': { theme: 'default', mode: 'dark' },
  'terminal-light': { theme: 'terminal', mode: 'light' },
  'terminal-dark': { theme: 'terminal', mode: 'dark' },
  'rpg-light': { theme: 'rpg', mode: 'light' },
  'rpg-dark': { theme: 'rpg', mode: 'dark' }
} as const satisfies Record<string, Look>
export type LookName = keyof typeof LOOKS

type StorageLike = ReturnType<typeof layoutStorage>
type ThemeRoot = Pick<HTMLElement, 'dataset' | 'classList'>

const listeners = new Set<() => void>()
let shown: Look = LOOKS.default

const isLookName = (value: unknown): value is LookName => typeof value === 'string' && Object.hasOwn(LOOKS, value)

export function lookName({ theme, mode }: Look): LookName {
  return theme === 'default' && mode === 'light' ? 'default' : `${theme}-${mode}` as Exclude<`${Theme}-${Mode}`, 'default-light'>
}

export function readLook(storage: StorageLike = layoutStorage()): Look {
  try { const saved = storage?.getItem(THEME_KEY); return LOOKS[isLookName(saved) ? saved : 'default'] } catch { return LOOKS.default }
}

export function currentLook(): Look { return shown }

export function subscribeLook(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function applyLook(look: Look, root: ThemeRoot = document.documentElement): void {
  const { theme, mode } = look
  if (theme === 'default') delete root.dataset.theme
  else root.dataset.theme = theme
  root.classList.toggle('dark', mode === 'dark')
  shown = look
  for (const listener of listeners) listener()
}

export function chooseLook(look: Look, storage: StorageLike = layoutStorage(), root: ThemeRoot = document.documentElement): void {
  applyLook(look, root)
  try { storage?.setItem(THEME_KEY, lookName(look)) } catch { /* 외부 제약: localStorage는 차단·용량 초과면 예외를 던진다. */ }
}
