import { useCallback, useMemo, useRef } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useJobRestart, useJobs } from '@/hooks/useJobs'
import { useLatestRef } from '@/hooks/useLatestRef'
import { createApi, errorMessage } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'
import { useModels } from '@/lib/modelsContext'
import { useSidecar } from '@/lib/sidecarContext'
import { subscribeCancelledJobs } from '@/lib/startedJobs'
import { alignWaits } from './alignWaits'
import { ALIGNER, ONBOARDING_MODELS } from './onboardingMemory'
import { onboardingQueue, useOnboarding } from './onboardingQueue'
import { onboardingModel, onboardingNameOf } from './pullPhase'

export function ModelPullRunner() {
  const sidecar = useSidecar()
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const api = useMemo(() => baseUrl && token ? createApi({ baseUrl, token }) : null, [baseUrl, token])
  const { models, refresh, pullJobs, setPullJob, finishPullJob } = useModels()
  const { round, reserved } = useOnboarding()
  const restart = useJobRestart()
  const latest = useLatestRef({ models, pullJobs })
  const loaded = models !== null
  const finished = useRef(new Set<string>())

  const dropModel = useCallback((modelId: string) => {
    const model = latest.current.models?.find((item) => item.id === modelId)
    const name = model && onboardingNameOf(model)
    if (name) onboardingQueue.drop(name)
  }, [latest])

  useAbortableEffect((signal) => {
    if (!api || !loaded || reserved) return
    void (async () => {
      for (const name of ONBOARDING_MODELS) {
        if (signal.aborted) return
        if (!onboardingQueue.has(name)) continue
        const model = onboardingModel(latest.current.models ?? [], name)
        if (!model || model.installed) { onboardingQueue.drop(name); continue }
        onboardingQueue.clearError(name)
        try {
          const { job_id: jobId } = await api.pullModel(model.id)
          if (signal.aborted) return
          restart(jobId)
          setPullJob(model.id, jobId)
        } catch (reason) {
          if (signal.aborted) return
          onboardingQueue.fail(name, errorMessage(reason, '모델을 받을 수 없습니다.'))
        }
      }
    })()
  }, [api, loaded, reserved, round, latest, restart, setPullJob])

  const settle = useCallback((states: Readonly<Record<string, JobEventsState>>) => {
    for (const [modelId, jobId] of Object.entries(pullJobs)) {
      const snapshot = states[jobId]?.snapshot
      if (snapshot?.id !== jobId || snapshot.status !== 'done' || finished.current.has(jobId)) continue
      finished.current.add(jobId)
      finishPullJob(jobId)
      void refresh().then(() => dropModel(modelId))
    }
  }, [pullJobs, refresh, finishPullJob, dropModel])
  useJobs(Object.values(pullJobs), settle)

  useAbortableEffect((signal) => {
    signal.addEventListener('abort', subscribeCancelledJobs((cancelled) => {
      const pulled = Object.entries(latest.current.pullJobs).find(([, jobId]) => jobId === cancelled)
      if (!pulled) return
      dropModel(pulled[0])
      if (pulled[0] === ALIGNER) alignWaits.clear()
    }))
  }, [latest, dropModel])

  return null
}
