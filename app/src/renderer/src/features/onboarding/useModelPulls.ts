import { useJobs } from '@/hooks/useJobs'
import type { Model } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'
import { useModels } from '@/lib/modelsContext'
import { ONBOARDING_MODELS, type OnboardingModel } from './onboardingMemory'
import { onboardingQueue, useOnboarding } from './onboardingQueue'
import { onboardingModel, pullPhase, type PullPhase } from './pullPhase'

export interface ModelPull { name: OnboardingModel; model: Model; pending: boolean; phase: PullPhase }
export interface FfmpegPull { waiting: boolean; installed: { id: string; at: string } | null }

function usePullFacts(names: readonly OnboardingModel[]) {
  const { models, error, pullJobs, settledPulls, refresh } = useModels()
  const { pending, errors } = useOnboarding()
  const found = names.flatMap((name) => {
    const model = models ? onboardingModel(models, name) : undefined
    return model ? [{ name, model, jobId: pullJobs[model.id] as string | undefined }] : []
  })
  const states = useJobs(found.flatMap(({ jobId }) => jobId ? [jobId] : []))
  const pulls = found.map(({ name, model, jobId }): ModelPull & { job: JobEventsState | undefined } => {
    const job = jobId ? states[jobId] : undefined
    const waited = pending.includes(name)
    const settled = jobId !== undefined && settledPulls.includes(jobId)
    return { name, model, job, pending: waited, phase: pullPhase({ installed: model.installed, pending: waited, jobId, job, settled, requestError: errors[name] }) }
  })
  return { loaded: models !== null, error, refresh, pending, pulls }
}

export function useModelPulls() {
  const { loaded, error, refresh, pending, pulls } = usePullFacts(ONBOARDING_MODELS)
  function resume(): void {
    if (!loaded) void refresh()
    onboardingQueue.resume()
  }
  return { loaded, error, pending, pulls, resume }
}

const FFMPEG = ['ffmpeg'] as const

function useFfmpegFacts() {
  const { loaded, error, refresh, pending, pulls } = usePullFacts(FFMPEG)
  const pull = pulls.at(0)
  const waiting = pull ? pull.phase.kind === 'waiting' || pull.phase.kind === 'running' : !loaded && !error && pending.includes('ffmpeg')
  return { loaded, error, refresh, pending, pull, waiting }
}

export function useFfmpegPull(): FfmpegPull {
  const { pull, waiting } = useFfmpegFacts()
  const snapshot = pull?.job?.snapshot
  return { waiting, installed: snapshot?.status === 'done' && pull?.phase.kind === 'done' ? { id: snapshot.id, at: snapshot.created_at } : null }
}

export function useFfmpegProgress() {
  const { loaded, error, refresh, pending, pull, waiting } = useFfmpegFacts()
  const unread: PullPhase = error ? { kind: 'failed', message: error } : { kind: loaded ? 'idle' : 'waiting' }
  function resume(): void {
    if (!loaded) void refresh()
    onboardingQueue.request('ffmpeg')
  }
  const unfinished = pull ? pull.pending && pull.phase.kind === 'failed' : !loaded && pending.includes('ffmpeg')
  return { waiting: waiting || unfinished, phase: pull?.phase ?? unread, resume }
}
