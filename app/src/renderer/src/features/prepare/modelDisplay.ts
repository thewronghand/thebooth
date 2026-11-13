import type { Model } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'

export function supportedModels(models: Model[]): Model[] {
  return models.filter((model) => model.supported)
}

export function formatSize(bytes: number): string {
  const size = Math.max(0, bytes)
  if (size >= 1_000_000_000) {
    const gigabytes = size / 1_000_000_000
    return `${Number(gigabytes.toFixed(gigabytes < 2 ? 1 : 2))}GB`
  }
  if (size >= 1_000_000) {
    const megabytes = size / 1_000_000
    return `${Number(megabytes.toFixed(megabytes < 100 ? 1 : 0))}MB`
  }
  if (size >= 1_000) return `${Number((size / 1_000).toFixed(1))}KB`
  return `${Math.round(size)}B`
}

export function purposeLabel(purpose: string): string {
  switch (purpose) {
    case 'vocal-separation': return '보컬 분리'
    case 'pitch-extraction': return '음높이 추출'
    case 'lyrics-alignment': return '가사 정렬'
    case 'tool': return '도구'
    default: return purpose
  }
}

export type ModelDisplayState =
  | 'installed' | 'available' | 'requesting' | 'connecting'
  | 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'connection-error'

export function modelDisplayState(
  model: Model,
  jobId: string | undefined,
  job: JobEventsState,
  requesting: boolean
): ModelDisplayState {
  if (requesting) return 'requesting'
  if (jobId) {
    if (job.error) return 'connection-error'
    if (!job.snapshot || job.snapshot.id !== jobId) return 'connecting'
    if (job.snapshot.status === 'done' && model.installed) return 'installed'
    return job.snapshot.status
  }
  return model.installed ? 'installed' : 'available'
}

export function canPullModel(status: ModelDisplayState, jobId: string | undefined, verification: { jobId: string; revision: number } | null, revision: number): boolean {
  return status === 'available' || status === 'failed' || status === 'cancelled' ||
    status === 'connection-error' || (status === 'done' && verification !== null && verification.jobId === jobId && revision > verification.revision)
}

export function downloadProgressLabel(progress: number | null): string {
  return progress === null ? '진행률 확인 중…' : progress >= 1 ? '확인하는 중…' : `${Math.round(progress * 100)}%`
}
