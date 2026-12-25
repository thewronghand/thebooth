export const DOT_ICON_THEMES = ['terminal-light', 'terminal-dark', 'rpg-light', 'rpg-dark'] as const
export type DotIconTheme = typeof DOT_ICON_THEMES[number]
export type AppIconTheme = 'default' | DotIconTheme
const THEMES: readonly unknown[] = ['default', ...DOT_ICON_THEMES] satisfies AppIconTheme[]

export const DOT_ICON_CELLS = 20
const INSETS = [3, 2, 1]
const MICROPHONE = [
  '...####...', '..######..', '..#..###..', '..######..', '..#..###..', '#.######.#', '#.######.#',
  '#.######.#', '#..####..#', '.#......#.', '..######..', '....##....', '....##....', '..######..'
]
const MICROPHONE_LEFT = 5
const MICROPHONE_TOP = 3
const COLORS: Readonly<Record<DotIconTheme, { paper: string; ink: string; edge: string }>> = {
  'terminal-dark': { paper: '#16120a', ink: '#ffb000', edge: '#ffb000' },
  'terminal-light': { paper: '#ffb000', ink: '#16120a', edge: '#ffb000' },
  'rpg-dark': { paper: '#1d2b7d', ink: '#ffffff', edge: '#ffd93b' },
  'rpg-light': { paper: '#ffffff', ink: '#26348c', edge: '#26348c' }
}

export function isAppIconTheme(value: unknown): value is AppIconTheme {
  return THEMES.includes(value)
}

function inside(column: number, row: number): boolean {
  const last = DOT_ICON_CELLS - 1
  if (column < 0 || row < 0 || column > last || row > last) return false
  const inset = INSETS[Math.min(row, last - row)] ?? 0
  return column >= inset && column <= last - inset
}

export function dotIconColor(theme: DotIconTheme, column: number, row: number): string | null {
  if (!inside(column, row)) return null
  const { paper, ink, edge } = COLORS[theme]
  if (MICROPHONE[row - MICROPHONE_TOP]?.[column - MICROPHONE_LEFT] === '#') return ink
  const surrounded = [[-1, 0], [1, 0], [0, -1], [0, 1]].every(([x, y]) => inside(column + x, row + y))
  return surrounded ? paper : edge
}
