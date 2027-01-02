import { useSyncExternalStore } from 'react'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import type { EditorProps } from './editorProps'
import { startHolds } from './startHolds'
import type { EditorWork } from './unsavedWork'

interface Options extends Pick<EditorProps, 'alignWait' | 'visible' | 'busy'> { occupied: boolean }

export function useAlignStart({ edits, screen, titles, inputs }: EditorWork, { alignWait, visible, busy, occupied }: Options): void {
  const freeTurn = useSyncExternalStore(startHolds.subscribe, startHolds.freeTurn, startHolds.freeTurn)
  const typing = inputs.drafted || titles.typing || screen.opacity.typing
  const writing = edits.pending || screen.pending || screen.saving || titles.pending
  const start = alignWait?.ready && visible && !busy && !occupied && freeTurn !== null && !edits.dirty && !typing && !writing ? alignWait.start : null
  useApplyEffect(() => { if (freeTurn === startHolds.freeTurn()) start?.() }, [start, freeTurn])
}
