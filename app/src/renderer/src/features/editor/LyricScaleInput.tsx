import { Slider } from '@thewrong/ui'
import { useId } from 'react'
import { IconAction } from '@/features/songs/IconAction'

const NORMAL = 100
const percent = (value: number): string => `${value}%`

export function LyricScaleInput({ value, disabled, onChange }: { value: number; disabled: boolean; onChange: (value: number) => void }) {
  const id = useId()
  return <div className="flex items-center gap-2">
    <label htmlFor={id} className="shrink-0">가사 크기</label>
    <Slider id={id} min={60} max={180} step={5} snapPoints={[NORMAL]} disabled={disabled} value={value} onValueChange={onChange} formatValue={percent} className="min-w-0 flex-1" />
    <output htmlFor={id} className="w-10 shrink-0 text-right tabular-nums">{percent(value)}</output>
    <IconAction label="가사 크기 100%로 되돌리기" icon="reset" quiet compact disabled={disabled || value === NORMAL} onClick={() => onChange(NORMAL)} />
  </div>
}
