import { useState } from 'react'
import { IconAction } from '@/features/songs/IconAction'
import { chooseLook, currentLook } from '@/features/theme/theme'

export function ThemeToggle() {
  const [on, setOn] = useState(() => currentLook().theme !== 'default')
  function toggle(): void {
    chooseLook(on ? { theme: 'default', mode: 'light' } : { theme: 'terminal', mode: 'dark' })
    setOn(!on)
  }
  return <IconAction label="TUI 테마" icon="terminal" inverse touch pressed={on} onClick={toggle} />
}
