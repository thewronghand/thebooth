import { useRef, useState } from 'react'
import { useJob } from '@/hooks/useJob'
import { errorMessage, type Api, type Song } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import { checkFolder, writeHelpText } from '@/lib/folderCheck'
import type { JobEventsState } from '@/lib/jobEvents'
import { recordingDesk } from './recordingDesk'

const FAILED = '녹음을 내보내지 못했습니다.'

async function exportFolderOf(song: Song): Promise<string> {
  const saved = song.export_defaults
  if (saved?.output_dir && saved.output_dir_picked) return saved.output_dir
  const { exportFolder, suggested } = await bridge().getFolderSettings()
  return exportFolder ?? saved?.output_dir ?? suggested.exportFolder
}
function pathIn(result: unknown): string | null {
  return typeof result === 'object' && result !== null && 'path' in result && typeof result.path === 'string' ? result.path : null
}

export function useRecordingExport(api: Api, song: Song, recordingId: string) {
  const [jobId, setJobId] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const finished = useRef<string | null>(null)
  const { snapshot, error } = useJob(jobId, ({ snapshot: next }: JobEventsState) => {
    const path = next?.status === 'done' ? pathIn(next.result) : null
    if (!path || !next || finished.current === next.id) return
    finished.current = next.id
    recordingDesk.exported(recordingId, path)
  })
  async function start(voiceDb: number): Promise<void> {
    setStarting(true); setFailure(null); setJobId(null)
    try {
      const folder = await exportFolderOf(song)
      const blocked = await checkFolder(api, folder, { create: true })
      if (blocked) { setFailure(writeHelpText(blocked)); return }
      setJobId((await api.exportRecording(song.id, recordingId, { output_dir: folder, voice_db: voiceDb })).job_id)
    } catch (reason) { setFailure(errorMessage(reason, FAILED)) } finally { setStarting(false) }
  }
  const running = snapshot ? snapshot.status === 'queued' || snapshot.status === 'running' : jobId !== null && !error
  return { start, busy: starting || running, error: failure ?? error ?? (snapshot?.status === 'failed' ? snapshot.error ?? FAILED : null) }
}
