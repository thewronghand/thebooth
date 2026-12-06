import { useEffect } from 'react'
import { useLatestRef } from './useLatestRef'

export function useInterval(callback: () => void, delayMs: number | null): void {
  const latest = useLatestRef(callback)
  useEffect(() => {
    if (delayMs === null) return
    const timer = setInterval(() => latest.current(), delayMs)
    return () => clearInterval(timer)
  }, [delayMs, latest])
}
