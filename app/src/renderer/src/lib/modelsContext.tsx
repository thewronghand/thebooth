import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createApi, errorMessage, type Model } from './api'
import { useSidecar } from './sidecarContext'

interface ModelsState {
  models: Model[] | null
  error: string | null
  revision: number
  refresh: () => Promise<boolean>
  /**
   * 모델 id → 마지막 받기 작업 id. 환경 설정 모델 목록과 만들기 창 드롭다운이 같은 표를 써서
   * 한쪽에서 시작한 받기를 다른 쪽도 이어 보인다. 처리 엔진에 다시 연결하면 비운다.
   */
  pullJobs: Record<string, string>
  setPullJob: (modelId: string, jobId: string) => void
}

const noPullJobs: Record<string, string> = {}
const ModelsContext = createContext<ModelsState>({ models: null, error: null, revision: 0, refresh: async () => false, pullJobs: noPullJobs, setPullJob: () => {} })

export function ModelsProvider({ children }: { children: ReactNode }) {
  const sidecar = useSidecar()
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const key = baseUrl && token ? JSON.stringify([baseUrl, token]) : null
  const api = useMemo(() => baseUrl && token ? createApi({ baseUrl, token }) : null, [baseUrl, token])
  const [state, setState] = useState<{ key: string; models: Model[] | null; error: string | null; revision: number } | null>(null)
  const latestRequest = useRef(0)
  const [pulls, setPulls] = useState<{ key: string; jobs: Record<string, string> } | null>(null)
  const setPullJob = useCallback((modelId: string, jobId: string) => {
    if (!key) return
    setPulls((previous) => ({ key, jobs: { ...(previous?.key === key ? previous.jobs : {}), [modelId]: jobId } }))
  }, [key])

  const refresh = useCallback(async (): Promise<boolean> => {
    if (!api || !key) return false
    const request = ++latestRequest.current
    try {
      const models = await api.listModels()
      if (request !== latestRequest.current) return false
      setState((previous) => ({ key, models, error: null, revision: previous?.key === key ? previous.revision + 1 : 1 }))
      return true
    } catch (error) {
      if (request !== latestRequest.current) return false
      setState((previous) => ({ key, models: previous?.key === key ? previous.models : null, revision: previous?.key === key ? previous.revision : 0, error: errorMessage(error, '모델 목록을 불러올 수 없습니다.') }))
      return false
    }
  }, [api, key])

  useEffect(() => {
    void refresh()
    return () => { latestRequest.current += 1 }
  }, [refresh])

  const current = state?.key === key ? state : null
  const pullJobs = pulls?.key === key ? pulls.jobs : noPullJobs
  const value = useMemo(() => ({ models: current?.models ?? null, error: current?.error ?? null, revision: current?.revision ?? 0, refresh, pullJobs, setPullJob }), [current, refresh, pullJobs, setPullJob])
  return <ModelsContext.Provider value={value}>{children}</ModelsContext.Provider>
}

export function useModels(): ModelsState {
  return useContext(ModelsContext)
}
