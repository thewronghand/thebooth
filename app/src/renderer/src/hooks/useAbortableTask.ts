import { useEffect } from 'react'
import { useLatestRef } from './useLatestRef'

export function useAbortableTask(task: (signal: AbortSignal) => void, key?: unknown): void {
  const latest = useLatestRef(task)
  useEffect(() => {
    if (key === null) return
    const controller = new AbortController()
    latest.current(controller.signal)
    return () => controller.abort()
  }, [key, latest])
}
