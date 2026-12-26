import { SegmentedControl } from '@thewrong/ui'
import { useRef } from 'react'
import { LockTip } from '@/components/LockTip'

export type TrackMode = 'lyrics' | 'pitch'
interface Props { mode: TrackMode; lock: string | null; onChange: (mode: TrackMode, byPointer: boolean) => void }

export function TrackSwitch({ mode, lock, onChange }: Props) {
  const byPointer = useRef(false)
  return <LockTip reason={lock}><div className="contents" onPointerDownCapture={() => { byPointer.current = true }} onKeyDownCapture={() => { byPointer.current = false }}><SegmentedControl aria-label="편집할 것" className="mr-2 h-8 w-28 [&_label>span]:py-0 [&_label:has(:disabled)]:opacity-40" value={mode} onValueChange={(next) => onChange(next, byPointer.current)} options={[{ value: 'lyrics', label: '가사' }, { value: 'pitch', label: '음정', disabled: lock !== null }]} /></div></LockTip>
}
