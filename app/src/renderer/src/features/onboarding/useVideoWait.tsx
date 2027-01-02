import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { filename, isVideoSource } from '@/features/songs/songSetup'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { useUnmount } from '@/hooks/useUnmount'
import { useFfmpegProgress } from './useModelPulls'
import { VideoWaitPanel } from './VideoWaitPanel'
import { videoWaits } from './videoWaits'

export interface VideoWait {
  mustWait: () => boolean
  holdSource: (path: string, proceed: (soundOnly: boolean) => void) => boolean
  hold: (name: string, proceed: (soundOnly: boolean) => void) => void
  cancel: () => void
  panel: ReactNode
}

export function useVideoWait(): VideoWait {
  const [owner] = useState(() => Symbol('video-wait'))
  const { waiting, phase, resume } = useFfmpegProgress()
  const latestWaiting = useLatestRef(waiting)
  const current = useSyncExternalStore(videoWaits.subscribe, videoWaits.get, videoWaits.get)
  const held = current?.owner === owner ? current : null
  const installed = phase.kind === 'done'
  useApplyEffect(() => {
    if (held && installed) void Promise.resolve().then(() => videoWaits.finish(held))
  }, [held, installed])
  useUnmount(() => videoWaits.clear(owner))

  const mustWait = (): boolean => latestWaiting.current
  const hold = (name: string, proceed: (soundOnly: boolean) => void): void => videoWaits.hold({ owner, name, proceed })
  function holdSource(path: string, proceed: (soundOnly: boolean) => void): boolean {
    videoWaits.clear()
    if (!isVideoSource(filename(path)) || !mustWait()) return false
    hold(filename(path), proceed)
    return true
  }
  const cancel = (): void => videoWaits.clear()
  return { mustWait, holdSource, hold, cancel, panel: held && <VideoWaitPanel name={held.name} phase={phase} onResume={resume} onWithoutVideo={() => videoWaits.finish(held, true)} onCancel={cancel} /> }
}
