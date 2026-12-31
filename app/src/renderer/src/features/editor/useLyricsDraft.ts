import { useState } from 'react'
import { useParked } from '@/components/useParked'
import { useRunningCloseToast } from '@/components/runningCloseToast'
import { CLEAN_LYRICS_DRAFT, lyricsUnsaved, sameLyricsDraft, type LyricsDraftStatus } from '@/features/songs/LyricsEditor'
import type { Song } from '@/lib/api'
import { useNotifiedState } from './useNotifiedState'

export function useLyricsDraft(song: Song, notifyUnsaved: () => void) {
  const [isOpen, setOpen, openNow] = useNotifiedState(false, notifyUnsaved)
  const [actionsTarget, setActionsTarget] = useState<HTMLDivElement | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const place = useParked()
  const warnCloseWhileRunning = useRunningCloseToast(isOpen && submitting)
  const [draft, setDraft, draftNow] = useNotifiedState(CLEAN_LYRICS_DRAFT, notifyUnsaved)
  return {
    isOpen, submitting, place, dirty: lyricsUnsaved(draft, song.has_lyrics), actionsTarget, setActionsTarget, setSubmitting, warnCloseWhileRunning,
    open: () => { setDraft(CLEAN_LYRICS_DRAFT); setSubmitting(false); setOpen(true) },
    close: () => setOpen(false),
    clean: () => setDraft(CLEAN_LYRICS_DRAFT),
    change: (next: LyricsDraftStatus) => setDraft((previous) => sameLyricsDraft(previous, next) ? previous : next),
    unsavedNow: () => openNow.current && lyricsUnsaved(draftNow.current, song.has_lyrics)
  }
}

export type LyricsDraft = ReturnType<typeof useLyricsDraft>
