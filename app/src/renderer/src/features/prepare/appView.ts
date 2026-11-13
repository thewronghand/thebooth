import type { RuntimeState, SidecarState } from '@shared/ipc'

export type Tab = 'prepare' | 'songs'
export const INITIAL_TAB: Tab = 'songs'

export function appView(runtime: RuntimeState, tab: Tab) {
  const ready = runtime.status === 'ready'
  const prepare = tab === 'prepare' || !ready
  return {
    showRuntime: prepare,
    showEngine: ready,
    showPrepare: prepare && ready,
    showSongs: !prepare && ready
  }
}

export function canRebuildRuntime(runtime: RuntimeState, sidecar: SidecarState): boolean {
  return runtime.status === 'ready' && runtime.variant !== 'development' &&
    (sidecar.status === 'failed' || sidecar.status === 'exited')
}
