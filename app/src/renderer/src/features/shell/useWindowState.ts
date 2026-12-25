import { useSyncExternalStore } from 'react'
import { reportFailure } from '@shared/reportFailure'
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { syncProjectWindow } from '@/lib/projectFile'
import type { EditorSession } from './useEditorSession'

export function useWindowState({ status, leaveGuards }: EditorSession): void {
  const editorUnsaved = useSyncExternalStore(leaveGuards.subscribe, leaveGuards.unsaved)
  const recordingLeft = useSyncExternalStore(recordingDesk.subscribe, () => recordingDesk.anyUnsaved() !== null)
  const open = status !== null
  const path = status?.path ?? null
  const title = status?.title ?? null
  const dirty = status?.dirty ?? false
  const unsaved = (open && editorUnsaved) || recordingLeft
  useApplyEffect(() => {
    void syncProjectWindow(open || unsaved ? { path, title, dirty, unsaved } : null).catch((reason: unknown) => reportFailure('[project] 창 상태 맞추기 실패', reason))
  }, [open, path, title, dirty, unsaved])
}
