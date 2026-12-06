import { useEffect } from 'react'
import { useLatestRef } from './useLatestRef'

export function useEventListener<E extends Event = Event>(target: EventTarget | null | undefined, type: string, handler: (event: E) => void, options?: { capture?: boolean; passive?: boolean }): void {
  const latest = useLatestRef(handler)
  const capture = options?.capture
  const passive = options?.passive
  useEffect(() => {
    if (!target) return
    const listener = (event: Event) => latest.current(event as E)
    target.addEventListener(type, listener, { capture, passive })
    return () => target.removeEventListener(type, listener, { capture })
  }, [target, type, capture, passive, latest])
}
