import { useRef, useState } from 'react'
import type { SidecarState } from '@shared/ipc'
import { useVisualizerExports } from '@/features/editor/live/useVisualizerExports'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { createApi, type Api } from '@/lib/api'
import { useSidecarSubscribe } from '@/lib/sidecarContext'

function createApiCache(): (baseUrl: string, token: string) => Api {
  let last: { baseUrl: string; token: string; api: Api } | null = null
  return (baseUrl, token) => {
    if (last?.baseUrl !== baseUrl || last.token !== token) last = { baseUrl, token, api: createApi({ baseUrl, token }) }
    return last.api
  }
}

export function useEngineApi(sidecar: SidecarState, onChange: () => void) {
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const [apiFor] = useState(createApiCache)
  const api = baseUrl && token ? apiFor(baseUrl, token) : null
  const [lastApi, setLastApi] = useState(api)
  if (api && api !== lastApi) setLastApi(api)
  const latest = useRef<Api | null>(api)
  const changed = useLatestRef(onChange)
  const subscribe = useSidecarSubscribe()
  useVisualizerExports(api, baseUrl, token)
  useAbortableEffect((signal) => {
    const unsubscribe = subscribe((next) => {
      latest.current = next.status === 'ready' ? apiFor(next.baseUrl, next.token) : null
      changed.current()
    })
    signal.addEventListener('abort', unsubscribe)
  }, [subscribe, apiFor, changed])

  return { api, lastApi: api ?? lastApi, now: () => latest.current, sessionKey: baseUrl && token ? JSON.stringify([baseUrl, token]) : 'not-ready' }
}
export type EngineApi = ReturnType<typeof useEngineApi>
