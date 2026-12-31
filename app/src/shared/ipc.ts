import type { AppIconTheme } from './dotIcon'
import type { WindowColors } from './titleBar'
import type { ErrorReport, ErrorSharing } from './errorReport'
import type { PhoneAppState } from './phoneApp'
import type { PhoneSendState } from './phoneSend'
import type { FolderCheck, FolderSettings, FolderSettingsState, PrepareFolderResult } from './writeAccess'
import type { UsageSharing } from './usageSharing'

export type { FolderCheck, FolderSettings, FolderSettingsState, PrepareFolderResult } from './writeAccess'

export type SidecarState =
  | { status: 'starting' }
  | { status: 'ready'; baseUrl: string; token: string }
  | { status: 'failed'; message: string; stderrTail: string[] }
  | { status: 'exited'; code: number | null; signal: string | null; stderrTail: string[] }

export type RuntimeVariant = 'default' | 'cpu' | 'cu126' | 'cu132'
export type RuntimeChoice = 'default' | 'gpu' | 'cpu'

export function runtimeChoices(platform: string): RuntimeChoice[] {
  return platform === 'win32' ? ['gpu', 'cpu'] : ['default']
}
export interface RuntimeCpuReason { cause: 'unsupported' | 'old-driver'; card: string }
export type RuntimeDevice = 'auto' | 'cpu'
export type RuntimeSyncReason = 'initial' | 'update' | 'rebuild'
export type RuntimeReconfigureRefusal = 'busy' | 'jobs-unknown' | 'in-progress' | 'unsupported-gpu' | 'old-driver'
export type RuntimeReconfigureResult = { ok: true } | { ok: false; reason: RuntimeReconfigureRefusal }

export type RuntimeState =
  | { status: 'checking'; startedAt: number }
  | { status: 'syncing'; startedAt: number; stage: 'resetting' | 'copying' | 'installing'; variant: RuntimeVariant; reason: RuntimeSyncReason; logs: string[]; stalled?: boolean; cpuReason?: RuntimeCpuReason }
  | { status: 'ready'; variant: RuntimeVariant | 'development'; device?: 'cpu'; movedToCpu?: string; reinstallForGpu?: true }
  | { status: 'failed'; message: string; logs: string[]; variant?: RuntimeVariant; cpuReason?: RuntimeCpuReason }
  | { status: 'cancelled'; variant?: RuntimeVariant; cpuReason?: RuntimeCpuReason }

export interface ReleaseNotes {
  version: string
  changes: string
}

export type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'latest'; version: string; notes: ReleaseNotes[] }
  | { status: 'available'; version: string; current: string; notes: ReleaseNotes[] }
  | { status: 'downloading'; version: string; progress: number }
  | { status: 'preparing'; version: string }
  | { status: 'ready'; version: string; message?: string }
  | { status: 'installing'; version: string }
  | { status: 'failed'; message: string; retry: 'check' | 'download' }

export const NOT_BOOTH_FILE_MESSAGE = '.booth 파일만 열 수 있습니다.'

export interface FileFilter {
  name: string
  extensions: string[]
}

export interface OpenFileOptions {
  title: string
  filters: FileFilter[]
}

export type ProjectMenuCommand = 'new' | 'open' | 'save' | 'save-as' | 'close'
export type CloseReason = 'close' | 'quit'
export type ProjectCommand =
  | { type: ProjectMenuCommand }
  | { type: 'close-request'; reason: CloseReason }
  | { type: 'open-path'; path: string }

export interface ProjectWindowState {
  path: string | null
  title: string | null
  dirty: boolean
  unsaved?: boolean
}

export const WINDOW_LAYOUTS = ['splash', 'setup', 'folders', 'start', 'editor'] as const
export type WindowLayout = typeof WINDOW_LAYOUTS[number]
export const FITTED_LAYOUTS = ['setup', 'folders'] as const satisfies readonly WindowLayout[]
export type FittedLayout = typeof FITTED_LAYOUTS[number]

export function isFittedLayout(value: unknown): value is FittedLayout {
  return (FITTED_LAYOUTS as readonly unknown[]).includes(value)
}

export interface SaveProjectOptions {
  defaultName: string
}

export interface TheboothApi {
  platform: 'darwin' | 'win32' | 'other'
  getRuntime(): Promise<RuntimeState>
  onRuntime(callback: (state: RuntimeState) => void): () => void
  retryRuntime(choice?: RuntimeChoice): Promise<void>
  cancelRuntime(): Promise<void>
  rebuildRuntime(): Promise<void>
  reconfigureRuntime(choice: RuntimeChoice): Promise<RuntimeReconfigureResult>
  changeRuntimeDevice(device: RuntimeDevice): Promise<RuntimeReconfigureResult>
  getSidecar(): Promise<SidecarState>
  onSidecar(callback: (state: SidecarState) => void): () => void
  restartSidecar(): Promise<void>
  recoverSidecar(baseUrl: string): Promise<RuntimeReconfigureResult>
  getUpdate(): Promise<UpdateState>
  onUpdate(callback: (state: UpdateState) => void): () => void
  checkUpdate(): Promise<void>
  downloadUpdate(): Promise<void>
  installUpdate(): Promise<void>
  dismissUpdate(): Promise<void>
  openFile(options: OpenFileOptions): Promise<string | null>
  openFolder(): Promise<string | null>
  getSongBackground(id: string): Promise<string | null>
  trashSong(id: string): Promise<void>
  showInFolder(path: string): Promise<void>
  showAlignmentLog(path: string): Promise<void>
  startPhoneSend(path: string): Promise<void>
  stopPhoneSend(): Promise<void>
  startRecording(): Promise<string>
  appendRecording(id: string, part: Uint8Array<ArrayBuffer>): Promise<void>
  discardRecording(id: string): Promise<void>
  onPhoneSend(callback: (state: PhoneSendState) => void): () => void
  startPhoneApp(): Promise<void>
  stopPhoneApp(): Promise<void>
  onPhoneApp(callback: (state: PhoneAppState) => void): () => void
  openExternal(url: string): Promise<void>
  reportError(report: ErrorReport): Promise<void>
  copyErrorInfo(): Promise<void>
  openFeedback(withErrors: boolean): Promise<void>
  getErrorSharing(): Promise<ErrorSharing>
  setErrorSharing(on: boolean): Promise<ErrorSharing>
  onErrorSharing(callback: (state: ErrorSharing) => void): () => void
  getUsageSharing(): Promise<UsageSharing>
  setUsageSharing(on: boolean): Promise<UsageSharing>
  onUsageSharing(callback: (state: UsageSharing) => void): () => void
  screenLost(): Promise<void>
  reloadWindow(): Promise<void>
  pathForFile(file: File): string
  openProjectDialog(): Promise<string | null>
  saveProjectDialog(options: SaveProjectOptions): Promise<string | null>
  defaultProjectFolder(): Promise<string>
  getFolderSettings(): Promise<FolderSettingsState>
  setFolderSettings(patch: Partial<FolderSettings>): Promise<FolderSettingsState>
  probeFolder(path: string, options?: { create?: boolean }): Promise<FolderCheck>
  prepareProjectFolder(path: string): Promise<PrepareFolderResult>
  setMigrating(running: boolean): Promise<void>
  setProjectWindow(state: ProjectWindowState | null): Promise<void>
  addRecentProject(path: string): Promise<void>
  closeWindow(): Promise<void>
  proceedClose(): Promise<void>
  cancelClose(): Promise<void>
  onProjectCommand(callback: (command: ProjectCommand) => void): () => void
  projectReady(): Promise<void>
  setWindowLayout(layout: WindowLayout): Promise<void>
  setAppIcon(theme: AppIconTheme): Promise<void>
  setWindowColors(colors: WindowColors): Promise<void>
  openAppMenu(): Promise<void>
  onFullScreen(callback: (on: boolean) => void): () => void
  onWindowTitle(callback: (title: string) => void): () => void
  fitWindow(layout: FittedLayout, contentHeight: number): Promise<void>
}
