import { useState } from 'react'
import { IconAction } from '@/features/songs/IconAction'
import { chooseTheme, currentTheme } from '@/features/theme/theme'

export function ThemeToggle() {
  const [theme, setTheme] = useState(() => currentTheme())
  const on = theme !== 'default'
  function toggle(): void {
    const next = on ? 'default' : 'terminal-dark'
    chooseTheme(next)
    setTheme(next)
  }
  return <IconAction label="TUI 테마" icon="terminal" inverse touch pressed={on} onClick={toggle} />
}
