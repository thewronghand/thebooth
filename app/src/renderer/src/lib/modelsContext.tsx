import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { createApi, errorMessage, type Model } from './api'
import { useSidecar } from './sidecarContext'

/**
 * 목록 다시 읽기 결과. 더 새 읽기에 밀린 요청은 그 새 읽기의 결과를 따른다(밀렸다고 실패로 보지 않는다).
 * 'stale'은 이어 받을 새 읽기 없이 버려진 경우(처리 엔진 다시 연결·언마운트)와, 다시 연결 전에 만든 옛 콜백이 늦게 불린 경우(읽지 않음)다.
 */
export type RefreshResult = 'ok' | 'failed' | 'stale'

interface ModelsState {
  models: Model[] | null
  error: string | null
  revision: number
  refresh: () => Promise<RefreshResult>
  /**
   * 모델 id → 마지막 받기 작업 id. 환경 설정 모델 목록과 만들기 창 드롭다운이 같은 표를 써서
   * 한쪽에서 시작한 받기를 다른 쪽도 이어 보인다. 처리 엔진에 다시 연결하면 비운다.
   */
  pullJobs: Record<string, string>
  setPullJob: (modelId: string, jobId: string) => void
  /** 표의 그 모델 칸이 아직 이 작업이면 지운다(처리 엔진이 기록을 잃은 옛 작업 정리). */
  forgetPullJob: (modelId: string, jobId: string) => void
}

const noPullJobs: Record<string, string> = {}
const ModelsContext = createContext<ModelsState>({ models: null, error: null, revision: 0, refresh: async () => 'failed', pullJobs: noPullJobs, setPullJob: () => {}, forgetPullJob: () => {} })

export function ModelsProvider({ children }: { children: ReactNode }) {
  const sidecar = useSidecar()
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const key = baseUrl && token ? JSON.stringify([baseUrl, token]) : null
  const api = useMemo(() => baseUrl && token ? createApi({ baseUrl, token }) : null, [baseUrl, token])
  const [state, setState] = useState<{ key: string; models: Model[] | null; error: string | null; revision: number } | null>(null)
  const latestRequest = useRef(0)
  // 가장 최근 읽기. 같은 연결에서 밀린 요청이 이 결과를 따른다.
  const latestRead = useRef<{ request: number; key: string; result: Promise<RefreshResult> } | null>(null)
  const [pulls, setPulls] = useState<{ key: string; jobs: Record<string, string> } | null>(null)
  // 다시 연결(key 바뀜) 전에 만든 콜백이 늦게 불려도 새 연결의 표를 옛 key로 덮지 않게, 갱신 시점의 key와 비교한다.
  const latestKey = useLatestRef(key)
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
    // 다시 연결 전에 만든 옛 콜백이 늦게 불리면 읽지 않는다. 읽으면 번호를 올려 새 연결의 진행 중 읽기를 밀어내고, 그 결과는 옛 key라 버려져 새 목록이 비게 된다
    if (latestKey.current !== key) return Promise.resolve('stale')
    const request = ++latestRequest.current
    // 같은 연결의 더 새 읽기가 있으면 그 결과를 따른다. 그런 읽기 없이 밀렸으면(다시 연결·언마운트) 버려진 것이다.
    const follow = (): Promise<RefreshResult> => {
      const latest = latestRead.current
      return latest && latest.key === key && latest.request === latestRequest.current && latest.request !== request ? latest.result : Promise.resolve('stale')
    }
    const result = (async (): Promise<RefreshResult> => {
      try {
        const models = await api.listModels()
        if (request !== latestRequest.current) return follow()
        setState((previous) => ({ key, models, error: null, revision: previous?.key === key ? previous.revision + 1 : 1 }))
        return 'ok'
      } catch (error) {
        if (request !== latestRequest.current) return follow()
        const message = errorMessage(error, '모델 목록을 불러올 수 없습니다.')
        setState((previous) => ({ key, models: previous?.key === key ? previous.models : null, revision: previous?.key === key ? previous.revision : 0, error: message }))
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
  const value = useMemo(() => ({ models: current?.models ?? null, error: current?.error ?? null, revision: current?.revision ?? 0, refresh, pullJobs, setPullJob, forgetPullJob }), [current, refresh, pullJobs, setPullJob, forgetPullJob])
  return <ModelsContext.Provider value={value}>{children}</ModelsContext.Provider>
}

export function useModels(): ModelsState {
  return useContext(ModelsContext)
}
