import { useEffect, type DependencyList } from 'react'

export function useApplyEffect(apply: () => void, deps: DependencyList): void {
  useEffect(() => { apply() }, deps)
}
