import { SegmentedControl } from '@thewrong/ui'
import { useState } from 'react'
import { syncAppIcon } from './appIcon'
import { chooseLook, currentLook, type Look, type Mode } from './theme'
import { ThemePopover } from './ThemePopover'
import { syncWindowColors } from './windowColors'

const MODES: { value: Mode; label: string }[] = [{ value: 'light', label: '라이트' }, { value: 'dark', label: '다크' }]

export function ThemeSetting() {
  const [look, setLook] = useState<Look>(() => currentLook())
  function choose(change: Partial<Look>): void {
    const next = { ...look, ...change }
    chooseLook(next)
    setLook(next)
    syncAppIcon(next)
    syncWindowColors()
  }
  return <section aria-label="테마" className="flex flex-wrap items-center justify-between gap-3">
    <h3 className="text-base font-semibold">테마</h3>
    <div className="flex flex-wrap items-center gap-3">
      <ThemePopover label="테마 선택" value={look.theme} mode={look.mode} className="w-32" onPick={(theme) => choose({ theme })} />
      <SegmentedControl aria-label="밝기 선택" className="w-40" value={look.mode} options={MODES} onValueChange={(mode) => choose({ mode })} />
    </div>
  </section>
}
