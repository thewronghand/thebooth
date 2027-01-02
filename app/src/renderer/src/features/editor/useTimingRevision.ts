import { useState } from 'react'
import { isMaking } from '@/features/songs/songLogic'
import type { JobSnapshot, Song } from '@/lib/api'
import { isTerminal } from '@/lib/jobEvents'

function finishedMake(...jobs: (JobSnapshot | null | undefined)[]): string | null {
  const last = jobs.find((job) => job && (job.kind === 'make' || job.kind === 'prepare') && isTerminal(job.status))
  return last ? `${last.id}:${last.status}` : null
}

export function useTimingRevision(song: Song, snapshot: JobSnapshot | null): string | null {
  const latest = finishedMake(snapshot, song.last_job)
  const [kept, setKept] = useState(latest)
  if (latest !== null && latest !== kept) setKept(latest)
  return latest ?? (isMaking(song) ? 'making' : kept)
}
