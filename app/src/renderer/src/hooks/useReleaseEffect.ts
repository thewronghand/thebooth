import { useEffect, type DependencyList } from 'react'
import { useLatestRef } from './useLatestRef'

export function useReleaseEffect(release: () => void, deps: DependencyList): void {
  const latest = useLatestRef(release)
  useEffect(() => () => latest.current(), deps)
}
