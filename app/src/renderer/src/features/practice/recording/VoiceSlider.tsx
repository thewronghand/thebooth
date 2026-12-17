import { Slider } from '@thewrong/ui'
import { useId } from 'react'

const VOICE_RANGE_DB = 12
const label = (db: number) => `${db > 0 ? '+' : ''}${db} dB`

export function VoiceSlider({ value, onChange, className }: { value: number; onChange: (db: number) => void; className: string }) {
  const id = useId()
  return <>
    <span id={id} className="shrink-0">목소리 크기</span>
    <Slider aria-labelledby={id} className={className} min={-VOICE_RANGE_DB} max={VOICE_RANGE_DB} step={1} snapPoints={[0]} value={value} valueTooltip formatValue={label} onValueChange={onChange} />
  </>
}
