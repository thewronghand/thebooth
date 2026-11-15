import { Slider } from '@thewrong/ui'

interface Props {
  value: string
  disabled: boolean
  onDraft: (value: string) => void
  onCommit: (value: string) => void
}

export function BoxOpacityInput({ value, disabled, onDraft, onCommit }: Props) {
  return <input className="w-20 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50"
    aria-label="박스 불투명도 숫자" type="number" min={10} max={100} step={1} disabled={disabled}
    value={value} onChange={(event) => onDraft(event.target.value)}
    onBlur={(event) => onCommit(event.currentTarget.value)}
    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />
}

interface ControlsProps {
  value: number
  draft: string
  disabled: boolean
  onSlide: (value: number) => void
  onDraft: (value: string) => void
  onCommit: (value: string) => void
}

export function BoxOpacityControls({ value, draft, disabled, onSlide, onDraft, onCommit }: ControlsProps) {
  return <div className="flex flex-wrap items-center gap-3">
    <label htmlFor="box-opacity" className="text-sm">불투명도</label>
    <Slider id="box-opacity" min={10} max={100} step={1} disabled={disabled} value={value} onValueChange={onSlide} formatValue={(value) => `${value}%`} style={{ width: '8rem' }} />
    <BoxOpacityInput disabled={disabled} value={draft} onDraft={onDraft} onCommit={onCommit} />
    <span className="text-sm">%</span>
  </div>
}
