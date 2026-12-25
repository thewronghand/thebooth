import { useCallback, useRef, useState } from 'react'

export function useNotifiedState<T>(initial: T | (() => T), notify: () => void): [T, (next: T | ((previous: T) => T)) => void, { readonly current: T }] {
  const [value, setValue] = useState(initial)
  const now = useRef(value)
  const set = useCallback((next: T | ((previous: T) => T)) => {
    const resolved = typeof next === 'function' ? (next as (previous: T) => T)(now.current) : next
    if (Object.is(resolved, now.current)) return
    now.current = resolved; setValue(resolved); notify()
  }, [notify])
  return [value, set, now]
}
