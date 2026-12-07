import { createContext, useContext, useState, type ReactNode } from 'react'
import type { RuntimeState } from '@shared/ipc'
import { bridge } from '@/lib/bridge'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'

const RuntimeContext = createContext<RuntimeState>({ status: 'checking', startedAt: Date.now() })

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<RuntimeState>(() => ({ status: 'checking', startedAt: Date.now() }))
  useAbortableEffect((signal) => {
    let receivedUpdate = false
    const unsubscribe = bridge().onRuntime((next) => {
      receivedUpdate = true
      if (!signal.aborted) setState(next)
    })
    signal.addEventListener('abort', unsubscribe)
    void bridge().getRuntime().then((next) => {
      if (!signal.aborted && !receivedUpdate) setState(next)
    }).catch(() => {
      if (!signal.aborted && !receivedUpdate) setState({ status: 'failed', message: '실행 환경 상태를 확인할 수 없습니다.', logs: [] })
    })
  }, [])
  return <RuntimeContext.Provider value={state}>{children}</RuntimeContext.Provider>
}

export function useRuntime(): RuntimeState { return useContext(RuntimeContext) }
