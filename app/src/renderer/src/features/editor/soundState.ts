import type { JobSnapshot, Song } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'

export type SoundState =
  | { phase: 'active'; label: string; progress: number | null; cancelling: boolean; error: string | null }
  | { phase: 'done' }
  | { phase: 'failed'; error: string | null }
  | { phase: 'cancelled' }

const STAGE_LABELS: Record<string, string> = { load: '원곡 불러오는 중', separate: '보컬 분리 중', pitch: '음높이 추출 중' }

function activeLabel(snapshot: JobSnapshot | null): string {
  if (snapshot?.cancel_requested) return '취소하는 중…'
  if (snapshot?.status === 'queued') return '곡 처리 대기 중'
  return STAGE_LABELS[snapshot?.stage ?? ''] ?? '곡 처리 중'
}

export function soundReady(song: Pick<Song, 'status'>): boolean {
  return song.status.separation === 'ready' && song.status.notes === 'ready'
}

export function soundFailedSince(song: Pick<Song, 'status' | 'job' | 'last_job'>, priorJob: string | null): boolean {
  const last = song.last_job
  return soundIdle(song) && last?.kind === 'prepare' && last.id !== priorJob && (last.status === 'failed' || last.status === 'cancelled')
}

export function soundIdle(song: Pick<Song, 'status' | 'job'>): boolean {
  return !soundReady(song) && song.job?.kind !== 'prepare' && song.job?.kind !== 'make'
}

export function soundState(song: Pick<Song, 'status' | 'job' | 'last_job'>, job: JobEventsState): SoundState | null {
  if (song.job?.kind === 'prepare') {
    const streamed = job.snapshot?.id === song.job.job_id
    const snapshot = streamed ? job.snapshot : null
    return {
      phase: 'active', label: activeLabel(snapshot), cancelling: snapshot?.cancel_requested ?? false,
      progress: snapshot?.status === 'running' ? snapshot.progress : null, error: job.error
    }
  }
  if (soundReady(song)) return { phase: 'done' }
  const last = song.last_job
  if (last?.kind !== 'prepare') return null
  if (last.status === 'failed') return { phase: 'failed', error: last.error }
  return last.status === 'cancelled' ? { phase: 'cancelled' } : null
}
