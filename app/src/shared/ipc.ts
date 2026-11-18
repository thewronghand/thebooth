export type SidecarState =
  | { status: 'starting' }
  | { status: 'ready'; baseUrl: string; token: string }
  | { status: 'failed'; message: string; stderrTail: string[] }
  | { status: 'exited'; code: number | null; signal: string | null; stderrTail: string[] }

export type RuntimeVariant = 'default' | 'cpu' | 'cu132'
export type RuntimeSyncReason = 'initial' | 'update' | 'rebuild'
export type RuntimeState =
  | { status: 'checking'; startedAt: number }
  | { status: 'syncing'; startedAt: number; stage: 'resetting' | 'copying' | 'installing'; variant: RuntimeVariant; reason: RuntimeSyncReason; logs: string[]; stalled?: boolean }
  | { status: 'ready'; variant: RuntimeVariant | 'development' }
  | { status: 'failed'; message: string; logs: string[]; variant?: RuntimeVariant }
  | { status: 'cancelled'; variant?: RuntimeVariant }

export interface FileFilter {
  name: string
  extensions: string[]
}

export interface OpenFileOptions {
  title: string
  filters: FileFilter[]
}

export interface TheboothApi {
  platform: 'darwin' | 'win32' | 'other'
  getRuntime(): Promise<RuntimeState>
  onRuntime(callback: (state: RuntimeState) => void): () => void
  retryRuntime(): Promise<void>
  cancelRuntime(): Promise<void>
  rebuildRuntime(): Promise<void>
  getSidecar(): Promise<SidecarState>
  onSidecar(callback: (state: SidecarState) => void): () => void
  restartSidecar(): Promise<void>
  openFile(options: OpenFileOptions): Promise<string | null>
  openFolder(): Promise<string | null>
  getSongBackground(id: string): Promise<string | null>
  trashSong(id: string): Promise<void>
  showInFolder(path: string): Promise<void>
  showAlignmentLog(path: string): Promise<void>
  pathForFile(file: File): string
}
