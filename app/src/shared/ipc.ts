export type SidecarState =
  | { status: 'starting' }
  | { status: 'ready'; baseUrl: string; token: string }
  | { status: 'failed'; message: string; stderrTail: string[] }
  | { status: 'exited'; code: number | null; signal: string | null; stderrTail: string[] }

export interface FileFilter {
  name: string
  extensions: string[]
}

export interface OpenFileOptions {
  title: string
  filters: FileFilter[]
}

export interface SaveFileOptions extends OpenFileOptions {
  defaultPath?: string
}

export interface TheboothApi {
  getSidecar(): Promise<SidecarState>
  onSidecar(callback: (state: SidecarState) => void): () => void
  restartSidecar(): Promise<void>
  openFile(options: OpenFileOptions): Promise<string | null>
  saveFile(options: SaveFileOptions): Promise<string | null>
  showInFolder(path: string): Promise<void>
  pathForFile(file: File): string
}
