import { SegmentedControl } from '@thewrong/ui'
import { useState } from 'react'
import { syncAppIcon } from './appIcon'
import { chooseTheme, currentTheme, type Theme } from './theme'

const OPTIONS: { value: Theme; label: string }[] = [{ value: 'default', label: '기본' }, { value: 'terminal-light', label: 'TUI 밝게' }, { value: 'terminal-dark', label: 'TUI 어둡게' }]

export function ThemeSetting() {
  const [theme, setTheme] = useState<Theme>(() => currentTheme())
  return <section aria-label="테마" className="flex items-center justify-between gap-3">
    <h3 className="text-base font-semibold">테마</h3>
    <SegmentedControl aria-label="테마 선택" className="w-80" value={theme} options={OPTIONS} onValueChange={(next) => { chooseTheme(next); setTheme(next); syncAppIcon(next) }} />
  </section>
}
