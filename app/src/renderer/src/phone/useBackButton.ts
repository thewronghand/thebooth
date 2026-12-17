import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { stage } from './native'

const handlers: (() => void)[] = []

export function listenBackButton(): void {
  void stage.addListener('back', () => {
    const top = handlers.at(-1)
    if (top) top()
    else void stage.goHome()
  })
}

export function useBackButton(active: boolean, handler: () => void): void {
  const latest = useLatestRef(handler)
  useAbortableEffect((signal) => {
    if (!active) return
    const entry = () => latest.current()
    handlers.push(entry)
    signal.addEventListener('abort', () => { handlers.splice(handlers.indexOf(entry), 1) })
  }, [active, latest])
}
