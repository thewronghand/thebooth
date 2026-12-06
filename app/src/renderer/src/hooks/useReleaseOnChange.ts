import { useEffect } from 'react'
import { useLatestRef } from './useLatestRef'

export function useReleaseOnChange(key: unknown, release: () => void): void {
  const latest = useLatestRef(release)
  useEffect(() => () => latest.current(), [key, latest])
}
