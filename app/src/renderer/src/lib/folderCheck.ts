import { FOLDER_WRITE_FAILED, WRITE_BLOCKED_CODE, type FolderCheck, type FolderFailure } from '@shared/writeAccess'
import { ApiError, errorMessage, NetworkError, type Api } from '@/lib/api'
import { bridge } from '@/lib/bridge'

export interface WriteHelp { message: string; executables: string[]; logPath?: string }

const APP_EXECUTABLE = 'thebooth.exe'
const PYTHON_EXECUTABLE = 'python.exe (thebooth 런타임)'

async function appPaths(): Promise<{ appExecutable: string; logPath?: string }> {
  try {
    const settings = await bridge().getFolderSettings()
    return { appExecutable: settings.appExecutable || APP_EXECUTABLE, ...(settings.logPath ? { logPath: settings.logPath } : {}) }
  } catch { return { appExecutable: APP_EXECUTABLE } }
}

async function help(message: string, blocked: boolean, python: string | null): Promise<WriteHelp> {
  if (!blocked || bridge().platform !== 'win32') return { message, executables: [] }
  const { appExecutable, logPath } = await appPaths()
  return { message, executables: [appExecutable, python || PYTHON_EXECUTABLE], ...(logPath ? { logPath } : {}) }
}

export async function writeHelpFromError(error: unknown): Promise<WriteHelp | null> {
  if (!(error instanceof ApiError) || typeof error.body !== 'object' || error.body === null) return null
  const body = error.body as Record<string, unknown>
  if (body.code !== WRITE_BLOCKED_CODE) return null
  return help(error.message, true, typeof body.executable === 'string' ? body.executable : null)
}

export function writeHelpFromFailure(failure: FolderFailure): Promise<WriteHelp> {
  return help(failure.message, failure.kind === 'write_blocked', null)
}

export async function checkFolder(api: Api, path: string, options: { create?: boolean } = {}): Promise<WriteHelp | null> {
  let main: FolderCheck
  try { main = await bridge().probeFolder(path, options) }
  catch { main = { ok: false, kind: 'failed', message: FOLDER_WRITE_FAILED } }
  if (!main.ok) return writeHelpFromFailure(main)
  try {
    await api.probeFolder(path)
    return null
  } catch (reason) {
    const blocked = await writeHelpFromError(reason)
    if (blocked) return blocked
    return { message: reason instanceof ApiError || reason instanceof NetworkError ? errorMessage(reason, FOLDER_WRITE_FAILED) : FOLDER_WRITE_FAILED, executables: [] }
  }
}

export function writeHelpText(value: WriteHelp): string {
  if (value.executables.length === 0) return value.message
  const names = value.executables.map((item) => item.slice(Math.max(item.lastIndexOf('\\'), item.lastIndexOf('/')) + 1))
  return `${value.message} 허용할 실행 파일: ${names.join(', ')}`
}
