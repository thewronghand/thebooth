import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { createApi, errorMessage, type Model } from './api'
import { useSidecar } from './sidecarContext'

export type RefreshResult = 'ok' | 'failed' | 'stale'

interface ModelsState {
  models: Model[] | null
  error: string | null
  revision: number
  refresh: () => Promise<RefreshResult>
  pullJobs: Record<string, string>
  setPullJob: (modelId: string, jobId: string) => void
  forgetPullJob: (modelId: string, jobId: string) => void
  settledPulls: readonly string[]
  finishPullJob: (jobId: string) => void
}

const noPullJobs: Record<string, string> = {}
const noSettledPulls: readonly string[] = []
const ModelsContext = createContext<ModelsState>({ models: null, error: null, revision: 0, refresh: async () => 'failed', pullJobs: noPullJobs, setPullJob: () => {}, forgetPullJob: () => {}, settledPulls: noSettledPulls, finishPullJob: () => {} })

export function ModelsProvider({ children }: { children: ReactNode }) {
  const sidecar = useSidecar()
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const key = baseUrl && token ? JSON.stringify([baseUrl, token]) : null
  const api = useMemo(() => baseUrl && token ? createApi({ baseUrl, token }) : null, [baseUrl, token])
  const [state, setState] = useState<{ key: string; models: Model[] | null; error: string | null; revision: number; settled: readonly string[] } | null>(null)
  const latestRequest = useRef(0)
  const latestRead = useRef<{ request: number; key: string; result: Promise<RefreshResult> } | null>(null)
  const [pulls, setPulls] = useState<{ key: string; jobs: Record<string, string> } | null>(null)
  const latestKey = useLatestRef(key)
  const finishedPulls = useRef(new Set<string>())
  const finishPullJob = useCallback((jobId: string) => { finishedPulls.current.add(jobId) }, [])
  const setPullJob = useCallback((modelId: string, jobId: string) => {
    if (!key) return
    setPulls((previous) => latestKey.current !== key ? previous : { key, jobs: { ...(previous?.key === key ? previous.jobs : {}), [modelId]: jobId } })
  }, [key, latestKey])
  const forgetPullJob = useCallback((modelId: string, jobId: string) => {
    if (!key) return
    setPulls((previous) => {
      if (latestKey.current !== key || previous?.key !== key || previous.jobs[modelId] !== jobId) return previous
      const jobs = { ...previous.jobs }
      delete jobs[modelId]
      return { key, jobs }
    })
  }, [key, latestKey])

  const refresh = useCallback((): Promise<RefreshResult> => {
    if (!api || !key) return Promise.resolve('failed')
    if (latestKey.current !== key) return Promise.resolve('stale')
    const request = ++latestRequest.current
    const settled = [...finishedPulls.current]
    const follow = (): Promise<RefreshResult> => {
      const latest = latestRead.current
      return latest && latest.key === key && latest.request === latestRequest.current && latest.request !== request ? latest.result : Promise.resolve('stale')
    }
    const result = (async (): Promise<RefreshResult> => {
      try {
        const models = await api.listModels()
        if (request !== latestRequest.current) return follow()
        setState((previous) => ({ key, models, error: null, revision: previous?.key === key ? previous.revision + 1 : 1, settled }))
        return 'ok'
      } catch (error) {
        if (request !== latestRequest.current) return follow()
        const message = errorMessage(error, '모델 목록을 불러올 수 없습니다.')
        setState((previous) => ({ key, models: previous?.key === key ? previous.models : null, revision: previous?.key === key ? previous.revision : 0, settled: previous?.key === key ? previous.settled : noSettledPulls, error: message }))
        return 'failed'
      }
    })()
    latestRead.current = { request, key, result }
    return result
  }, [api, key, latestKey])

  useAbortableEffect((signal) => {
    void refresh()
    signal.addEventListener('abort', () => { latestRequest.current += 1 })
  }, [refresh])

  const current = state?.key === key ? state : null
  const pullJobs = pulls?.key === key ? pulls.jobs : noPullJobs
  const value = useMemo(() => ({ models: current?.models ?? null, error: current?.error ?? null, revision: current?.revision ?? 0, settledPulls: current?.settled ?? noSettledPulls, refresh, pullJobs, setPullJob, forgetPullJob, finishPullJob }), [current, refresh, pullJobs, setPullJob, forgetPullJob, finishPullJob])
  return <ModelsContext.Provider value={value}>{children}</ModelsContext.Provider>
}

export function useModels(): ModelsState {
  return useContext(ModelsContext)
}
