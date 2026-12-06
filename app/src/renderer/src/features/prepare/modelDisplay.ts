import type { SelectOption } from '@thewrong/ui'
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

/**
 * 만들기 모달 드롭다운 항목의 한 줄 설명(라벨 없이). 모델마다 하나, 여기 한 곳에만 둔다.
 * manifest 설명·"하는 일"·"어울리는 곡"을 줄여 만들었다. 없는 모델은 manifest 설명을 쓴다.
 */
export const MODEL_SUMMARIES: Readonly<Record<string, string>> = {
  htdemucs: '보컬 전체를 빼는 기본 모델. 빠르고 가벼워 독창 위주 곡에 무난',
  'melband-roformer': '보컬 전체를 더 깨끗하게 빼는 모델. MR에 남는 보컬이 거슬리는 곡에 적합',
  'melband-roformer-karaoke': '리드 보컬만 빼는 가라오케 모델. 코러스/화음이 많은 곡에 적합',
  fcpe: '기본 추출기. 가볍고 빠르지만 쉬는 구간의 잔향도 음으로 잡을 수 있음',
  rmvpe: '쉬는 구간을 음으로 잘못 잡는 일이 적은 추출기. 아주 짙은 잔향에는 불리'
}

/** FCPE는 torchfcpe 패키지에 들어 있어 manifest에 없다. 크기는 기획 결정 기록(동봉 가중치 43MB) 기준. */
export const FCPE_SIZE = 43_000_000

/**
 * 드롭다운 항목: 모델명(미지원·미설치 표시) + 오른쪽 용량 + 아래 한 줄 설명. 쓸 수 없는 모델은 끈다.
 * 미지원은 받아도 쓸 수 없으므로(설치 액션도 없다) 미설치보다 먼저 표시한다.
 */
export function modelOption(model: Model, label = model.id): SelectOption {
  const note = !model.supported ? ' (지원하지 않음)' : !model.installed ? ' (미설치)' : ''
  return { value: model.id, label: `${label}${note}`, trailing: formatSize(model.size), description: MODEL_SUMMARIES[model.id] ?? model.description, disabled: !model.installed || !model.supported }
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

/** 브라우저로 열 라이선스 페이지. 이름이 있고 https 주소일 때만. */
export function licenseLink(model: Model): string | null {
  const url = model.license_url
  return model.license_name && url && /^https:\/\//.test(url) ? url : null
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
