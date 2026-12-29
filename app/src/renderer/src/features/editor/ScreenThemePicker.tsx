import { Checkbox, Select, type SelectOption } from '@thewrong/ui'
import { LockTip } from '@/components/LockTip'
import { THEMES } from '@/features/theme/theme'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import type { ScreenTheme } from '@/lib/api'
import { drawsDots } from './visualizer'

const FOLLOW_APP = 'app'
const THEME_OPTIONS: SelectOption[] = [{ value: FOLLOW_APP, label: '앱 테마대로' }, ...THEMES]

interface Props {
  theme?: ScreenTheme
  dots?: boolean
  disabled: boolean
  dotsLock: string | null
  onChange: (choice: { screenTheme?: ScreenTheme; screenDots?: boolean }) => void
}

export function ScreenThemePicker({ theme, dots, disabled, dotsLock, onChange }: Props) {
  const style = useVisualizerStyle(theme)
  const chooseTheme = (value: string) => onChange({ screenTheme: THEMES.find((item) => item.value === value)?.value, screenDots: undefined })
  const chooseDots = (on: boolean) => onChange({ screenDots: on === drawsDots(style) ? undefined : on })
  return <>
    <Select variant="box" size="small" label="테마" labelOption="sustain" aria-label="화면 테마" disabled={disabled} value={theme ?? FOLLOW_APP} options={THEME_OPTIONS} onValueChange={chooseTheme} />
    <LockTip fill reason={dotsLock}><label className="flex items-center gap-2"><Checkbox.Line size={20} aria-label="비주얼라이저 도트" disabled={disabled || dotsLock !== null} checked={drawsDots(style, dots)} onChange={(event) => chooseDots(event.target.checked)} />비주얼라이저 도트</label></LockTip>
  </>
}
