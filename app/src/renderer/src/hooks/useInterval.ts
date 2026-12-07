import { useEffect } from 'react'
import { interval } from '@/lib/scheduler'
import { useLatestRef } from './useLatestRef'

export function useInterval(callback: () => void, delayMs: number | null): void {
  const latest = useLatestRef(callback)
  useEffect(() => {
    if (delayMs === null) return
    return interval(() => latest.current(), delayMs)
  }, [delayMs, latest])
}
