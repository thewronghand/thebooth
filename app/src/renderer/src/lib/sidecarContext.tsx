import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import type { SidecarState } from '@shared/ipc'
import { bridge } from '@/lib/bridge'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'

type SidecarListener = (state: SidecarState) => void
export type SubscribeSidecar = (listener: SidecarListener) => () => void

const SidecarContext = createContext<SidecarState>({ status: 'starting' })
const SidecarSubscribeContext = createContext<SubscribeSidecar>(() => () => {})

export function SidecarProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SidecarState>({ status: 'starting' })
  const [listeners] = useState(() => new Set<SidecarListener>())
  const subscribe = useCallback<SubscribeSidecar>((listener) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, [listeners])

  useAbortableEffect((signal) => {
    let receivedUpdate = false
    const change = (next: SidecarState) => {
      setState(next)
      for (const listener of [...listeners]) listener(next)
    }
    const unsubscribe = bridge().onSidecar((next) => {
      receivedUpdate = true
      if (!signal.aborted) change(next)
    })
    signal.addEventListener('abort', unsubscribe)
    void bridge().getSidecar().then((next) => {
      if (!signal.aborted && !receivedUpdate) change(next)
    }).catch(() => {
      if (!signal.aborted && !receivedUpdate) change({ status: 'failed', message: '처리 엔진 상태를 확인할 수 없습니다.', stderrTail: [] })
    })
  }, [listeners])

  return <SidecarSubscribeContext.Provider value={subscribe}><SidecarContext.Provider value={state}>{children}</SidecarContext.Provider></SidecarSubscribeContext.Provider>
}

export function useSidecar(): SidecarState {
  return useContext(SidecarContext)
}

export function useSidecarSubscribe(): SubscribeSidecar {
  return useContext(SidecarSubscribeContext)
}
