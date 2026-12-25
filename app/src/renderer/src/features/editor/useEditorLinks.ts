import type { RefObject } from 'react'
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import type { EditorProps } from './editorProps'
import type { LeaveDecision, LeaveGuardRegistration, LeaveReason } from './leaveGuards'

interface EditorNow {
  position: number
  duration: number
  playing: boolean
  pauseMixer: () => void
  pausePractice: () => void
  blocked: () => string | null
  ask: (reason?: LeaveReason) => Promise<LeaveDecision>
  discardRecording: () => void
  settle: () => Promise<string | null>
  flush: () => Promise<string | null>
  unsaved: () => boolean
  busy: () => boolean
}

interface Links extends Pick<EditorProps, 'registerLeaveGuard' | 'registerTasteBridge'> {
  registrationRef: RefObject<LeaveGuardRegistration | null>
  notifyUnsaved: () => void
  hasLyrics: boolean
}

export function useEditorLinks(latest: { readonly current: EditorNow }, { registerLeaveGuard, registerTasteBridge, registrationRef, notifyUnsaved, hasLyrics }: Links): void {
  useAbortableEffect((signal) => {
    const registered = registerLeaveGuard?.({ blocked: () => latest.current.blocked(), ask: (reason) => latest.current.ask(reason), onLeave: () => { latest.current.pauseMixer(); latest.current.pausePractice(); latest.current.discardRecording() }, settle: () => latest.current.settle(), beforeSave: () => latest.current.flush(), unsaved: () => latest.current.unsaved(), busy: () => latest.current.busy() }) ?? null
    registrationRef.current = registered
    signal.addEventListener('abort', () => { registered?.(); registrationRef.current = null })
  }, [registerLeaveGuard, latest, registrationRef])
  useApplyEffect(notifyUnsaved, [notifyUnsaved, hasLyrics])
  useAbortableEffect((signal) => { signal.addEventListener('abort', recordingDesk.subscribe(notifyUnsaved)) }, [notifyUnsaved])
  useAbortableEffect((signal) => {
    const unregister = registerTasteBridge?.({
      get position() { return latest.current.position },
      get duration() { return latest.current.duration },
      pause: () => { if (latest.current.playing) latest.current.pauseMixer(); latest.current.pausePractice() }
    })
    if (unregister) signal.addEventListener('abort', unregister)
  }, [registerTasteBridge, latest])
}
