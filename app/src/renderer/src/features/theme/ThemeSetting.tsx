import { Popover, SegmentedControl, UnstyledButton } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { syncAppIcon } from './appIcon'
import { chooseLook, currentLook, THEMES, type Look, type Mode, type Theme } from './theme'
import { ThemeGrid } from './ThemeGrid'
import { syncWindowColors } from './windowColors'

const MODES: { value: Mode; label: string }[] = [{ value: 'light', label: '라이트' }, { value: 'dark', label: '다크' }]

export function ThemeSetting() {
  const [look, setLook] = useState<Look>(() => currentLook())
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
  function choose(change: Partial<Look>): void {
    const next = { ...look, ...change }
    chooseLook(next)
    setLook(next)
    syncAppIcon(next)
    syncWindowColors()
  }
  function pick(theme: Theme): void {
    choose({ theme })
    setOpen(false)
    trigger.current?.focus()
  }
  const name = THEMES.find(({ value }) => value === look.theme)?.label
  return <section aria-label="테마" className="flex flex-wrap items-center justify-between gap-3">
    <h3 className="text-base font-semibold">테마</h3>
    <div className="flex flex-wrap items-center gap-3">
      <Popover open={open} onOpenChange={setOpen} className="w-[min(28rem,calc(var(--view-height)*0.71_+_1.6rem))] max-w-none p-3" content={<ThemeGrid value={look.theme} mode={look.mode} onPick={pick} />} trigger={<UnstyledButton ref={trigger} aria-label={`테마 선택, 지금 ${name}`} className="flex h-9 w-32 items-center justify-between gap-2 rounded-lg border border-slate-300 bg-surface px-3 text-sm hover:bg-slate-50">
        <span className="truncate">{name}</span>
        <Icon name="chevron-down" size={16} aria-hidden="true" className="shrink-0 text-slate-500" />
      </UnstyledButton>} />
      <SegmentedControl aria-label="밝기 선택" className="w-40" value={look.mode} options={MODES} onValueChange={(mode) => choose({ mode })} />
    </div>
  </section>
}
