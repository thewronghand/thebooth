import type { RuntimeState, SidecarState } from '@shared/ipc'

export function appView(runtime: RuntimeState) {
  const ready = runtime.status === 'ready'
  return {
    showRuntime: !ready,
    showEngine: ready,
    showSongs: ready
  }
}

export function canRebuildRuntime(runtime: RuntimeState, sidecar: SidecarState): boolean {
  return runtime.status === 'ready' && runtime.variant !== 'development' &&
    (sidecar.status === 'failed' || sidecar.status === 'exited')
}
