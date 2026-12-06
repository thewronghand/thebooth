import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { RuntimeState } from '@shared/ipc'
import { bridge } from '@/lib/bridge'

const RuntimeContext = createContext<RuntimeState>({ status: 'checking', startedAt: Date.now() })

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<RuntimeState>(() => ({ status: 'checking', startedAt: Date.now() }))
  useEffect(() => {
    let active = true
    let receivedUpdate = false
    const unsubscribe = bridge().onRuntime((next) => {
      receivedUpdate = true
      if (active) setState(next)
    })
    void bridge().getRuntime().then((next) => {
      if (active && !receivedUpdate) setState(next)
    }).catch(() => {
      if (active && !receivedUpdate) setState({ status: 'failed', message: '실행 환경 상태를 확인할 수 없습니다.', logs: [] })
    })
    return () => { active = false; unsubscribe() }
  }, [])
  return <RuntimeContext.Provider value={state}>{children}</RuntimeContext.Provider>
}

export function useRuntime(): RuntimeState { return useContext(RuntimeContext) }
