import type { Model } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'
import { ONBOARDING_MODELS, type OnboardingModel } from './onboardingMemory'

export type PullPhase =
  | { kind: 'idle' } | { kind: 'waiting' } | { kind: 'done' }
  | { kind: 'running'; progress: number | null }
  | { kind: 'failed'; message: string }

export interface PullFacts {
  installed: boolean
  pending: boolean
  jobId: string | undefined
  job: JobEventsState | undefined
  settled: boolean
  requestError: string | undefined
}

export function onboardingNameOf(model: Model): OnboardingModel | undefined {
  return ONBOARDING_MODELS.find((name) => name === (model.arch === 'ffmpeg' ? 'ffmpeg' : model.id))
}

export function onboardingModel(models: readonly Model[], name: OnboardingModel): Model | undefined {
  return models.find((model) => model.supported && onboardingNameOf(model) === name)
}

export function missingOnboardingModels(models: readonly Model[]): OnboardingModel[] {
  return ONBOARDING_MODELS.filter((name) => onboardingModel(models, name)?.installed === false)
}

export function pullPhase({ installed, pending, jobId, job, settled, requestError }: PullFacts): PullPhase {
  const snapshot = job?.snapshot?.id === jobId ? job?.snapshot : null
  const jobError = jobId ? job?.error : null
  if (!jobError && snapshot?.status === 'running') {
    const downloading = snapshot.stage === 'download' && snapshot.progress !== null
    return { kind: 'running', progress: downloading ? Math.max(0, Math.min(1, snapshot.progress ?? 0)) : null }
  }
  if (!jobError && snapshot?.status === 'queued') return { kind: 'waiting' }
  if (installed || (snapshot?.status === 'done' && !settled)) return { kind: 'done' }
  if (requestError) return { kind: 'failed', message: requestError }
  if (jobError) return { kind: 'failed', message: jobError }
  if (snapshot?.status === 'failed') return { kind: 'failed', message: snapshot.error ?? '모델을 받지 못했습니다.' }
  return pending || (jobId && !snapshot) ? { kind: 'waiting' } : { kind: 'idle' }
}

export function phaseLabel(phase: PullPhase): string {
  switch (phase.kind) {
    case 'running': return phase.progress === null ? '받는 중' : phase.progress >= 1 ? '확인 중' : `${Math.round(phase.progress * 100)}%`
    case 'waiting': return '대기 중'
    case 'done': return '완료'
    default: return ''
  }
}

export function phaseProgress(phase: PullPhase): number | null {
  return phase.kind === 'running' ? phase.progress : phase.kind === 'done' ? 1 : 0
}
