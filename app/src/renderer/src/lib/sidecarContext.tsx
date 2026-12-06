import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { SidecarState } from '@shared/ipc'
import { bridge } from '@/lib/bridge'

const SidecarContext = createContext<SidecarState>({ status: 'starting' })

export function SidecarProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SidecarState>({ status: 'starting' })

  useEffect(() => {
    let active = true
    let receivedUpdate = false
    const unsubscribe = bridge().onSidecar((next) => {
      receivedUpdate = true
      if (active) setState(next)
    })
    void bridge().getSidecar().then((next) => {
      if (active && !receivedUpdate) setState(next)
    }).catch(() => {
      if (active && !receivedUpdate) setState({ status: 'failed', message: '처리 엔진 상태를 확인할 수 없습니다.', stderrTail: [] })
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  return <SidecarContext.Provider value={state}>{children}</SidecarContext.Provider>
}

export function useSidecar(): SidecarState {
  return useContext(SidecarContext)
}
