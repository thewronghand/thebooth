import { useRef, useState } from 'react'
import type { EditorMode } from '@/features/practice/ModeSwitch'
import { practiceLock } from '@/features/practice/practiceLogic'
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import type { Song } from '@/lib/api'
import type { useConfirm } from '@/components/useConfirm'

interface Options { confirm: ReturnType<typeof useConfirm>['confirm']; pause: () => void; setRepeating: (repeating: boolean) => void }

export function useEditorMode(song: Song, { confirm, pause, setRepeating }: Options) {
  const [mode, setMode] = useState<EditorMode>(() => recordingDesk.keptFor(song.id) ? 'practice' : 'edit')
  const practicePauseRef = useRef<(() => void) | null>(null)
  const lock = practiceLock(song)
  if (mode === 'practice' && lock !== null) setMode('edit')
  const practicing = mode === 'practice' && lock === null
  const editorRootRef = useRef<HTMLDivElement>(null)
  const practiceRootRef = useRef<HTMLElement>(null)
  const shownPracticing = useRef(practicing)
  useApplyEffect(() => {
    if (shownPracticing.current === practicing) return
    shownPracticing.current = practicing
    const focusLost = document.activeElement === null || document.activeElement === document.body
    if (focusLost) (practicing ? practiceRootRef : editorRootRef).current?.focus()
  }, [practicing])
  async function change(next: EditorMode): Promise<void> {
    practicePauseRef.current?.()
    if (next === 'edit' && recordingDesk.unsaved(song.id)) {
      if (!await confirm({ title: '녹음 버리기', message: '내보내지 않은 녹음을 버리고 편집으로 갈까요?', action: '버리고 이동' })) return
    }
    recordingDesk.discard(song.id)
    pause(); setRepeating(false); setMode(next)
  }
  return { practicing, lock, change, pausePractice: () => practicePauseRef.current?.(), practicePauseRef, editorRootRef, practiceRootRef }
}
