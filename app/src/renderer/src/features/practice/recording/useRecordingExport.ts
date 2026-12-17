import { useRef, useState } from 'react'
import { useJob } from '@/hooks/useJob'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'
import { errorMessage, type Api, type JobSnapshot, type Song } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import { checkFolder, writeHelpText } from '@/lib/folderCheck'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { timeout } from '@/lib/scheduler'
import { recordingDesk } from './recordingDesk'
import type { KeptRecording } from './recordingStore'

const FAILED = '녹음을 내보내지 못했습니다.'
const CHECK_MS = 500

async function exportFolderOf(song: Song): Promise<string> {
  const saved = song.export_defaults
  if (saved?.output_dir && saved.output_dir_picked) return saved.output_dir
  const { exportFolder, suggested } = await bridge().getFolderSettings()
  return exportFolder ?? saved?.output_dir ?? suggested.exportFolder
}
function pathIn(result: unknown): string | null {
  return typeof result === 'object' && result !== null && 'path' in result && typeof result.path === 'string' ? result.path : null
}

export function useRecordingExport(api: Api, song: Song, { id, exporting }: KeptRecording) {
  const [jobId, setJobId] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const finished = useRef<string | null>(null)
  useJob(jobId, ({ snapshot: next, error: lost }: JobEventsState) => {
    if (!jobId || finished.current === jobId) return
    if (next && isTerminal(next.status)) { finished.current = jobId; end(next); return }
    if (lost) { finished.current = jobId; void endWithoutStream(jobId, lost) }
  })
  function end(job: JobSnapshot): void {
    if (job.status === 'failed') setFailure(job.error ?? FAILED)
    recordingDesk.exportEnded(id, job.status === 'done' ? pathIn(job.result) : null)
  }
  async function endWithoutStream(lostJob: string, lost: string): Promise<void> {
    try {
      let job = await api.getJob(lostJob)
      while (!isTerminal(job.status)) {
        await new Promise<void>((resolve) => { timeout(resolve, CHECK_MS) })
        if (!recordingDesk.keptFor(song.id)?.exporting) return
        job = await api.getJob(lostJob)
      }
      end(job)
    } catch { setFailure(lost); recordingDesk.exportEnded(id, null) }
  }
  useReleaseEffect(() => recordingDesk.exportEnded(id, null), [id])
  async function start(voiceDb: number): Promise<void> {
    recordingDesk.exportStarted(id); setFailure(null); setJobId(null)
    try {
      const folder = await exportFolderOf(song)
      const blocked = await checkFolder(api, folder, { create: true })
      if (recordingDesk.keptFor(song.id)?.id !== id) return
      if (blocked) { setFailure(writeHelpText(blocked)); recordingDesk.exportEnded(id, null); return }
      setJobId(await recordingDesk.startJob(id, api, () => api.exportRecording(song.id, id, { output_dir: folder, voice_db: voiceDb })))
    } catch (reason) { recordingDesk.exportEnded(id, null); setFailure(errorMessage(reason, FAILED)) }
  }
  return { start, busy: exporting, error: failure }
}
