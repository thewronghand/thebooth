import type { RuntimeState, SidecarState, WindowLayout } from '@shared/ipc'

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

export type AppScreen = 'prepare' | 'start' | 'editor'

export function appScreen(runtime: RuntimeState, sidecar: SidecarState, projectOpen: boolean): AppScreen {
  if (projectOpen) return 'editor'
  return runtime.status === 'ready' && sidecar.status === 'ready' ? 'start' : 'prepare'
}

export function windowLayoutOf(screen: AppScreen, runtime: RuntimeState, sidecar: SidecarState, folderLoading: boolean): WindowLayout {
  if (screen === 'editor') return 'editor'
  if (screen === 'start') return folderLoading ? 'splash' : 'start'
  if (runtime.status === 'checking' || (runtime.status === 'ready' && sidecar.status === 'starting')) return 'splash'
  return 'setup'
}
