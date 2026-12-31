import { Checkbox } from '@thewrong/ui'
import { LockTip } from '@/components/LockTip'

interface Props { name: string; shown: boolean; lock: string | null; disabled: boolean; onChange: (shown: boolean) => void }

export function OutlineCheck({ name, shown, lock, disabled, onChange }: Props) {
  return <LockTip fill reason={disabled ? null : lock}><label className={`flex items-center gap-2 ${lock ? 'text-slate-400' : ''}`}><Checkbox.Line size={20} aria-label={`${name} 외곽선`} disabled={disabled || lock !== null} checked={shown && lock === null} onChange={(event) => onChange(event.target.checked)} />외곽선</label></LockTip>
}
