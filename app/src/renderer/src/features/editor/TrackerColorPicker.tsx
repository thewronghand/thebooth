import { SegmentedControl, Tooltip, UnstyledButton } from '@thewrong/ui'
import { LockTip } from '@/components/LockTip'
import type { TrackerColor } from '@/lib/api'
import type { Tone } from './live/palette'
import { SWATCHES, SWATCH_NAMES, type Swatch } from './trackerColors'

const NEEDS_BACKDROP = '배경 사진이나 영상을 넣으면 고를 수 있습니다.'
const FIRST_SWATCH: Swatch = 'blue'

type Way = 'theme' | 'picked' | 'auto'

interface Props { place: string; color: TrackerColor | undefined; backed: boolean; tone: Tone | 'auto'; disabled: boolean; onChange: (color: TrackerColor | undefined) => void }

function swatchFill(swatch: Swatch, tone: Tone | 'auto'): string {
  const { dark, light } = SWATCHES[swatch]
  return tone === 'auto' ? `linear-gradient(135deg, ${dark} 50%, ${light} 50%)` : SWATCHES[swatch][tone]
}

export function TrackerColorPicker({ place, color: saved, backed, tone, disabled, onChange }: Props) {
  const color = saved === 'auto' && !backed ? undefined : saved
  const way: Way = color === undefined ? 'theme' : color === 'auto' ? 'auto' : 'picked'
  const options = [{ value: 'theme' as const, label: '테마 색', disabled }, { value: 'picked' as const, label: '직접 고르기', disabled }, { value: 'auto' as const, label: <LockTip reason={disabled || backed ? null : NEEDS_BACKDROP}>자동</LockTip>, disabled: disabled || !backed }]
  return <div className="space-y-2">
    <SegmentedControl aria-label={`${place} 트래커 색`} className="h-8 w-full [&_label>span]:py-0 [&_label:has(:disabled)]:opacity-40" value={way} options={options} onValueChange={(next: Way) => onChange(next === 'theme' ? undefined : next === 'auto' ? 'auto' : FIRST_SWATCH)} />
    <div role="group" aria-label={`${place} 트래커 색 견본`} className="flex justify-between px-1">
      {SWATCH_NAMES.map((swatch) => <Tooltip key={swatch} content={SWATCHES[swatch].name}><UnstyledButton aria-label={SWATCHES[swatch].name} aria-pressed={color === swatch} disabled={disabled} className="size-5 rounded-full border border-slate-400 aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-brand-500 aria-pressed:outline-solid disabled:opacity-40" style={{ background: swatchFill(swatch, tone) }} onClick={() => onChange(swatch)} /></Tooltip>)}
    </div>
  </div>
}
