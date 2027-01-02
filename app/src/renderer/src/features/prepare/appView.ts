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

export interface LayoutContext {
  folderGate: 'loading' | 'setup' | 'models' | false
  foldersDecided: boolean
  revealed: boolean
  settingsOpen: boolean
}

export function windowLayoutOf(screen: AppScreen, runtime: RuntimeState, sidecar: SidecarState, { folderGate, foldersDecided, revealed, settingsOpen }: LayoutContext): WindowLayout {
  if (screen === 'editor') return 'editor'
  if (screen === 'start') {
    if (folderGate === 'setup' || folderGate === 'models') return 'folders'
    if (folderGate === 'loading' && !(revealed && foldersDecided)) return 'splash'
    return 'start'
  }
  if (settingsOpen) return 'start'
  if (runtime.status === 'checking' || (runtime.status === 'ready' && sidecar.status === 'starting')) return 'splash'
  return 'setup'
}
