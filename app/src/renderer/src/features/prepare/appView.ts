import type { RuntimeState, SidecarState } from '@shared/ipc'

export type Tab = 'prepare' | 'make'
export const INITIAL_TAB: Tab = 'prepare'

export function appView(runtime: RuntimeState, tab: Tab) {
  const ready = runtime.status === 'ready'
  return {
    showRuntime: tab === 'prepare',
    showEngine: ready,
    showPrepare: tab === 'prepare' && ready,
    showMake: tab === 'make' && ready,
    showMakeHelp: tab === 'make' && !ready
  }
}

export function canRebuildRuntime(runtime: RuntimeState, sidecar: SidecarState): boolean {
  return runtime.status === 'ready' && runtime.variant !== 'development' &&
    (sidecar.status === 'failed' || sidecar.status === 'exited')
}
