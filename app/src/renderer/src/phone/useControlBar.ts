import { useRef, useState } from 'react'
import { useUnmount } from '@/hooks/useUnmount'
import { timeout } from '@/lib/scheduler'

const BAR_MS = 3000

export function useControlBar() {
  const [awake, setAwake] = useState(false)
  const sleep = useRef<(() => void) | null>(null)
  useUnmount(() => sleep.current?.())

  function wake(): void {
    sleep.current?.()
    setAwake(true)
    sleep.current = timeout(() => setAwake(false), BAR_MS)
  }
  function toggle(): void {
    if (!awake) { wake(); return }
    sleep.current?.()
    setAwake(false)
  }
  return { awake, wake, toggle }
}
