import { UnstyledButton } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useRef, type KeyboardEvent } from 'react'
import { ThemeThumbnail } from '@/features/practice/calibration/ThemeThumbnail'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { THEMES, type Mode, type Theme } from './theme'

const columnsOf = (items: readonly HTMLElement[]): number => items.filter(({ offsetTop }) => offsetTop === items[0].offsetTop).length

export function nextIndex(key: string, index: number, count: number, columns: number): number | null {
  const steps: Readonly<Record<string, number>> = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - columns, ArrowDown: index + columns, Home: 0, End: count - 1 }
  const next = steps[key]
  return next === undefined ? null : next >= 0 && next < count ? next : index
}

interface Props { value: Theme; mode: Mode; onPick: (theme: Theme) => void }

export function ThemeGrid({ value, mode, onPick }: Props) {
  const list = useRef<HTMLDivElement>(null)
  useApplyEffect(() => { list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus() }, [])
  function move(event: KeyboardEvent<HTMLDivElement>): void {
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]'))
    const next = nextIndex(event.key, items.indexOf(document.activeElement as HTMLElement), items.length, columnsOf(items))
    if (next === null) return
    event.preventDefault()
    event.stopPropagation()
    items[next].focus()
  }
  return <div ref={list} role="listbox" aria-label="테마" className="grid grid-cols-4 gap-2" onKeyDown={move}>
    {THEMES.map(({ value: theme, label }) => {
      const picked = theme === value
      return <UnstyledButton key={theme} role="option" aria-selected={picked} aria-label={label} tabIndex={picked ? 0 : -1} className="theme-tile" data-tile-theme={theme} data-tile-mode={mode} onClick={() => onPick(theme)}>
        <ThemeThumbnail theme={theme} mode={mode} className="block aspect-square w-full" />
        <span aria-hidden="true" className="theme-logo"><span data-name={label}>{label}</span></span>
        {picked && <span aria-hidden="true" className="theme-tile-mark rounded-full"><Icon name="check" size={14} /></span>}
      </UnstyledButton>
    })}
  </div>
}
