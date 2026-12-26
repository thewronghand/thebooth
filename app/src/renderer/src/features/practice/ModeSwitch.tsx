import { SegmentedControl } from '@thewrong/ui'
import { LockTip } from '@/components/LockTip'

export type EditorMode = 'edit' | 'practice'
interface Props { mode: EditorMode; lock: string | null; onChange: (mode: EditorMode) => void }

export function ModeSwitch({ mode, lock, onChange }: Props) {
  return <LockTip reason={lock}><SegmentedControl aria-label="화면 전환" className="h-9 w-32 [&_label>span]:py-0 [&_label:has(:disabled)]:opacity-40" value={mode} onValueChange={onChange} options={[{ value: 'edit', label: '편집' }, { value: 'practice', label: '연습', disabled: lock !== null }]} /></LockTip>
}
