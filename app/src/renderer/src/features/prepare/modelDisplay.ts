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

/** 환경 설정 모델 목록의 유형별 섹션 순서. 모르는 유형은 맨 뒤에 그 이름으로 붙인다. */
const SECTION_ORDER = ['vocal-separation', 'pitch-extraction', 'lyrics-alignment', 'tool']

export interface ModelSection { purpose: string; label: string; models: Model[] }

/** 모델을 유형별 섹션(보컬 분리 / 음높이 추출 / 가사 정렬 / 도구)으로 나눈다. 빈 섹션은 뺀다. 섹션 안 순서는 manifest 순서. */
export function modelSections(models: Model[]): ModelSection[] {
  const purposes = [...SECTION_ORDER, ...models.map((model) => model.purpose).filter((purpose) => !SECTION_ORDER.includes(purpose))]
  return [...new Set(purposes)]
    .map((purpose) => ({ purpose, label: purposeLabel(purpose), models: models.filter((model) => model.purpose === purpose) }))
    .filter((section) => section.models.length > 0)
}

/** "License – MIT". 원 배포처에 표기가 없으면 "License – 명시 없음". */
export function licenseLabel(model: Model): string {
  return `License – ${model.license_name || '명시 없음'}`
}

/** 브라우저로 열 라이선스 페이지. 이름이 있고 http(s) 주소일 때만. */
export function licenseLink(model: Model): string | null {
  const url = model.license_url
  return model.license_name && url && /^https?:\/\//.test(url) ? url : null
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
