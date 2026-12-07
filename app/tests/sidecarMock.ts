import type { SidecarState } from '@shared/ipc'

export function sidecarMock(current: () => unknown) {
  const listeners = new Set<(state: SidecarState) => void>()
  let seen: unknown
  const subscribe = (listener: (state: SidecarState) => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  return {
    useSidecar: () => {
      const state = current()
      if (state !== seen) {
        seen = state
        queueMicrotask(() => { for (const listener of [...listeners]) listener(state as SidecarState) })
      }
      return state
    },
    useSidecarSubscribe: () => subscribe,
    emitSidecar: (state: unknown) => { for (const listener of [...listeners]) listener(state as SidecarState) }
  }
}
