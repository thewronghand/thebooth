import { useEffect, type DependencyList } from 'react'

export function useAbortableEffect(task: (signal: AbortSignal) => void, deps: DependencyList): void {
  useEffect(() => {
    const controller = new AbortController()
    task(controller.signal)
    return () => controller.abort()
  }, deps)
}
