import { Popover, UnstyledButton } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { THEMES, type Mode, type Theme } from './theme'
import { ThemeGrid } from './ThemeGrid'

interface Props<Value extends Theme | undefined> {
  label: string
  value: Value
  mode: Mode
  follow?: string
  disabled?: boolean
  className: string
  onPick: (theme: Value | Theme) => void
}

export function ThemePopover<Value extends Theme | undefined>({ label, value, mode, follow, disabled = false, className, onPick }: Props<Value>) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  useAbortableEffect((signal) => {
    if (!open) return
    const leave = (event: KeyboardEvent) => {
      if (!['Escape', 'Tab'].includes(event.key) || event.isComposing) return
      if (event.key === 'Escape') event.stopPropagation()
      setOpen(false)
      trigger.current?.focus()
    }
    window.addEventListener('keydown', leave, true)
    signal.addEventListener('abort', () => window.removeEventListener('keydown', leave, true))
  }, [open])
  function pick(theme: Value | Theme): void {
    onPick(theme)
    setOpen(false)
    trigger.current?.focus()
  }
  const name = THEMES.find((theme) => theme.value === value)?.label ?? follow
  return <Popover open={open} onOpenChange={setOpen} className="w-[min(28rem,calc(var(--view-height)*0.71_+_1.6rem))] max-w-none p-3" content={<ThemeGrid value={value} mode={mode} follow={follow} onPick={pick} />} trigger={<UnstyledButton ref={trigger} aria-label={`${label}, 지금 ${name}`} disabled={disabled} className={`theme-trigger flex h-control-small items-center justify-between gap-slot-small rounded-control-small border-control border-border-subtle bg-bg-surface px-control-pad-small text-control-small text-fg-default transition-colors disabled:opacity-40 ${className}`}>
    <span className="truncate">{name}</span>
    <Icon name="chevron-down" strokeWidth={1.5} aria-hidden="true" className="h-slot-icon-small w-slot-icon-small shrink-0 text-fg-muted" />
  </UnstyledButton>} />
}
