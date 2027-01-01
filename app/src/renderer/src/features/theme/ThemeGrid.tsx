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

export function nextBelow(key: string, index: number, count: number, columns: number): number | null {
  if (key === 'Home' || (key === 'ArrowLeft' && index <= 1) || (key === 'ArrowUp' && index <= columns)) return 0
  if (index === 0) return key === 'ArrowDown' || key === 'ArrowRight' ? 1 : key === 'End' ? count - 1 : null
  const next = nextIndex(key, index - 1, count - 1, columns)
  return next === null ? null : next + 1
}

interface Props<Value extends Theme | undefined> { value: Value; mode: Mode | Readonly<Record<Theme, Mode>>; follow?: string; onPick: (theme: Value | Theme) => void }

export function ThemeGrid<Value extends Theme | undefined>({ value, mode, follow, onPick }: Props<Value>) {
  const list = useRef<HTMLDivElement>(null)
  const modeOf = (theme: Theme): Mode => typeof mode === 'string' ? mode : mode[theme]
  useApplyEffect(() => { list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus() }, [])
  function move(event: KeyboardEvent<HTMLDivElement>): void {
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]'))
    const index = items.indexOf(document.activeElement as HTMLElement)
    const next = follow ? nextBelow(event.key, index, items.length, columnsOf(items.slice(1))) : nextIndex(event.key, index, items.length, columnsOf(items))
    if (next === null) return
    event.preventDefault()
    event.stopPropagation()
    items[next].focus()
  }
  const option = (theme: Value | Theme, label: string) => ({ role: 'option', 'aria-selected': theme === value, 'aria-label': label, tabIndex: theme === value ? 0 : -1, onClick: () => onPick(theme) })
  return <div ref={list} role="listbox" aria-label="테마" className="grid grid-cols-4 gap-2" onKeyDown={move}>
    {follow && <UnstyledButton {...option(undefined as Value, follow)} className="col-span-4 flex h-9 items-center justify-between rounded-lg border border-slate-300 px-3 text-sm hover:bg-slate-50 aria-selected:border-brand-600 aria-selected:bg-brand-50">
      {follow}
      {value === undefined && <Icon name="check" size={14} aria-hidden="true" />}
    </UnstyledButton>}
    {THEMES.map(({ value: theme, label }) => <UnstyledButton key={theme} {...option(theme, label)} className="theme-tile" data-tile-theme={theme} data-tile-mode={modeOf(theme)}>
      <ThemeThumbnail theme={theme} mode={modeOf(theme)} className="block aspect-square w-full" />
      <span aria-hidden="true" className="theme-logo"><span data-name={label}>{label}</span></span>
      {theme === value && <span aria-hidden="true" className="theme-tile-mark rounded-full"><Icon name="check" size={14} /></span>}
    </UnstyledButton>)}
  </div>
}
