import { Checkbox } from '@thewrong/ui'
import { useSyncExternalStore, type ReactNode } from 'react'
import { LockTip } from '@/components/LockTip'
import { currentLook, subscribeLook } from '@/features/theme/theme'
import { ThemePopover } from '@/features/theme/ThemePopover'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import type { ScreenTheme } from '@/lib/api'
import { drawsDots } from './visualizer'

interface Props {
  theme?: ScreenTheme
  dots?: boolean
  disabled: boolean
  dotsLock: string | null
  children?: ReactNode
  onChange: (choice: { screenTheme?: ScreenTheme; screenDots?: boolean }) => void
}

export function ScreenThemePicker({ theme, dots, disabled, dotsLock, children, onChange }: Props) {
  const style = useVisualizerStyle(theme)
  const { mode } = useSyncExternalStore(subscribeLook, currentLook, currentLook)
  const chooseDots = (on: boolean) => onChange({ screenDots: on === drawsDots(style) ? undefined : on })
  return <>
    <div>
      <span aria-hidden="true" className="mb-2 block text-xs font-medium text-fg-muted">테마</span>
      <ThemePopover label="화면 테마" follow="앱 테마대로" value={theme} mode={mode} disabled={disabled} className="w-full" onPick={(screenTheme) => onChange({ screenTheme, screenDots: undefined })} />
    </div>
    {children}
    <LockTip fill reason={dotsLock}><label className="flex items-center gap-2"><Checkbox.Line size={20} aria-label="비주얼라이저 도트" disabled={disabled || dotsLock !== null} checked={drawsDots(style, dots)} onChange={(event) => chooseDots(event.target.checked)} />비주얼라이저 도트</label></LockTip>
  </>
}
