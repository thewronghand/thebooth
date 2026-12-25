import { useRef, useState } from 'react'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import type { KeptRecording } from '@/features/practice/recording/recordingStore'
import { useUnmount } from '@/hooks/useUnmount'
import { recordings } from '@/phone/native'
import { withEncoder, withJobs } from './openWorkers'
import { phoneDesk, recordedSource } from './phoneDesk'
import { exportSong, type Saved } from './songExport'
import type { SongResult } from './songResult'
import { reportFailure } from '@shared/reportFailure'

const FAILED = '녹음을 내보내지 못했습니다. 저장 공간을 확인하고 다시 내보내 주세요.'
const OLD_ANDROID = '안드로이드 10 이상에서만 내보낼 수 있습니다.'
const SHARE_FAILED = '공유 창을 열지 못했습니다.'

export function useSongExport({ title, artist }: PracticeFile, { id, frames }: KeptRecording, result: SongResult) {
  const [progress, setProgress] = useState<number | null>(null)
  const [saved, setSaved] = useState<Saved | null>(null)
  const [error, setError] = useState<string | null>(null)
  const stop = useRef<AbortController | null>(null)
  useUnmount(() => stop.current?.abort())

  async function start(voiceDb: number): Promise<void> {
    const controller = new AbortController()
    const { signal } = controller
    stop.current = controller
    setProgress(0); setError(null)
    phoneDesk.exportStarted(id)
    let uri: string | null = null
    try {
      const { allowed } = await recordings.canPublish()
      if (signal.aborted) return
      if (!allowed) { setError(OLD_ANDROID); return }
      const done = await withJobs(signal, (run) => withEncoder(signal, (encode) =>
        exportSong(result, recordedSource({ id, frames }), { id, title, artist, voiceDb }, { run, encode }, (value) => { if (!signal.aborted) setProgress(value) }, signal)))
      uri = done.uri
      setSaved(done)
    } catch (reason) {
      if (signal.aborted) return
      reportFailure('[recording] 녹음을 내보내지 못했습니다.', reason)
      setError(FAILED)
    } finally {
      phoneDesk.exportEnded(id, uri)
      setProgress(null)
    }
  }
  function share(): void {
    if (!saved) return
    setError(null)
    recordings.share(saved).catch(() => setError(SHARE_FAILED))
  }
  return { start: (voiceDb: number) => void start(voiceDb), share, progress, saved, error }
}
