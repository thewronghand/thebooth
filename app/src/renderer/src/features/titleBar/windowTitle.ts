import { useSyncExternalStore } from 'react'
import { bridge } from '@/lib/bridge'

const listeners = new Set<() => void>()
let shown = ''

const currentTitle = (): string => shown

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function watchWindowTitle(initial = document.title): () => void {
  shown = initial
  return bridge().onWindowTitle((title) => {
    shown = title
    for (const listener of listeners) listener()
  })
}

export function useWindowTitle(): string {
  return useSyncExternalStore(subscribe, currentTitle, currentTitle)
}
