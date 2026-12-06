import { createContext, useContext, useState, type ReactNode } from 'react'
import type { SidecarState } from '@shared/ipc'
import { bridge } from '@/lib/bridge'
import { useAbortableTask } from '@/hooks/useAbortableTask'

const SidecarContext = createContext<SidecarState>({ status: 'starting' })

export function SidecarProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SidecarState>({ status: 'starting' })

  useAbortableTask((signal) => {
    let receivedUpdate = false
    const unsubscribe = bridge().onSidecar((next) => {
      receivedUpdate = true
      if (!signal.aborted) setState(next)
    })
    signal.addEventListener('abort', unsubscribe)
    void bridge().getSidecar().then((next) => {
      if (!signal.aborted && !receivedUpdate) setState(next)
    }).catch(() => {
      if (!signal.aborted && !receivedUpdate) setState({ status: 'failed', message: '처리 엔진 상태를 확인할 수 없습니다.', stderrTail: [] })
    })
  })

  return <SidecarContext.Provider value={state}>{children}</SidecarContext.Provider>
}

export function useSidecar(): SidecarState {
  return useContext(SidecarContext)
}
