import { useJobs } from '@/hooks/useJobs'
import type { Model } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'
import { useModels } from '@/lib/modelsContext'
import { ALIGNER, ONBOARDING_MODELS, type OnboardingModel } from './onboardingMemory'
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

function useSinglePull(name: OnboardingModel) {
  const { loaded, error, refresh, pending, pulls } = usePullFacts([name])
  const pull = pulls.at(0)
  const unread: PullPhase = error ? { kind: 'failed', message: error } : { kind: loaded ? 'idle' : 'waiting' }
  const waiting = pull ? pull.phase.kind === 'waiting' || pull.phase.kind === 'running' : !loaded && !error && pending.includes(name)
  const unfinished = pull ? pull.pending && pull.phase.kind === 'failed' : !loaded && pending.includes(name)
  function resume(): void {
    if (!loaded) void refresh()
    onboardingQueue.request(name)
  }
  return { snapshot: pull?.job?.snapshot, phase: pull?.phase ?? unread, waiting, unfinished, resume }
}

export function useFfmpegPull(): FfmpegPull {
  const { snapshot, phase, waiting } = useSinglePull('ffmpeg')
  return { waiting, installed: snapshot?.status === 'done' && phase.kind === 'done' ? { id: snapshot.id, at: snapshot.created_at } : null }
}

export function useFfmpegProgress() {
  const { phase, waiting, unfinished, resume } = useSinglePull('ffmpeg')
  return { waiting: waiting || unfinished, phase, resume }
}

export function useAlignerPull() {
  const { snapshot, phase, waiting, resume } = useSinglePull(ALIGNER)
  return { waitable: phase.kind === 'done' || (waiting && !snapshot?.cancel_requested), phase, resume }
}
