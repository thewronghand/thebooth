import { layoutStorage } from '@/features/editor/panelLayout'
import type { ScreenTheme } from '@/lib/api'

export const THEME_KEY = 'thebooth.theme.v1'
export type Theme = ScreenTheme | 'synth' | 'dither' | 'akira' | 'jelly' | 'riso'
export type Mode = 'light' | 'dark'
export const SCREEN_THEMES: readonly { value: ScreenTheme; label: string }[] = [{ value: 'default', label: '기본' }, { value: 'terminal', label: 'TUI' }, { value: 'rpg', label: 'RPG' }]
export const THEMES: readonly { value: Theme; label: string }[] = [
  ...SCREEN_THEMES,
  { value: 'synth', label: '신스' },
  { value: 'dither', label: '디더' },
  { value: 'akira', label: '아키라' },
  { value: 'jelly', label: '젤리' },
  { value: 'riso', label: '리소' }
]
export interface Look { theme: Theme; mode: Mode }
export type LookName = 'default' | Exclude<`${Theme}-${Mode}`, 'default-light'>

const MODES: readonly Mode[] = ['light', 'dark']
const DEFAULT_LOOK: Look = { theme: 'default', mode: 'light' }
const ROUND_THEMES: ReadonlySet<Theme> = new Set(['default', 'synth', 'jelly'])

type StorageLike = ReturnType<typeof layoutStorage>
type ThemeRoot = Pick<HTMLElement, 'dataset' | 'classList'>

const listeners = new Set<() => void>()
let shown: Look = DEFAULT_LOOK

export function lookName({ theme, mode }: Look): LookName {
  return theme === 'default' && mode === 'light' ? 'default' : `${theme}-${mode}` as LookName
}

const LOOKS: ReadonlyMap<string, Look> = new Map(THEMES.flatMap(({ value: theme }) => MODES.map((mode) => [lookName({ theme, mode }), { theme, mode }])))

export function readLook(storage: StorageLike = layoutStorage()): Look {
  try { return LOOKS.get(storage?.getItem(THEME_KEY) ?? '') ?? DEFAULT_LOOK } catch { return DEFAULT_LOOK }
}

export const isSquare = (theme: Theme): boolean => !ROUND_THEMES.has(theme)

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
