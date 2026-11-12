import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createApi, errorMessage, type Model } from './api'
import { useSidecar } from './sidecarContext'

interface ModelsState {
  models: Model[] | null
  error: string | null
  revision: number
  refresh: () => Promise<boolean>
}

const ModelsContext = createContext<ModelsState>({ models: null, error: null, revision: 0, refresh: async () => false })

export function ModelsProvider({ children }: { children: ReactNode }) {
  const sidecar = useSidecar()
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const key = baseUrl && token ? JSON.stringify([baseUrl, token]) : null
  const api = useMemo(() => baseUrl && token ? createApi({ baseUrl, token }) : null, [baseUrl, token])
  const [state, setState] = useState<{ key: string; models: Model[] | null; error: string | null; revision: number } | null>(null)
  const latestRequest = useRef(0)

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
  const value = useMemo(() => ({ models: current?.models ?? null, error: current?.error ?? null, revision: current?.revision ?? 0, refresh }), [current, refresh])
  return <ModelsContext.Provider value={value}>{children}</ModelsContext.Provider>
}

export function useModels(): ModelsState {
  return useContext(ModelsContext)
}
