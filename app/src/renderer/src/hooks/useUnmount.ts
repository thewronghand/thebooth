import { useEffect } from 'react'
import { useLatestRef } from './useLatestRef'

export function useUnmount(callback: () => void): void {
  const latest = useLatestRef(callback)
  useEffect(() => () => latest.current(), [latest])
}
