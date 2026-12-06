import { FOLDER_WRITE_FAILED, WRITE_BLOCKED_CODE, type FolderCheck, type FolderFailure } from '@shared/writeAccess'
import { ApiError, errorMessage, NetworkError, type Api } from '@/lib/api'
import { bridge } from '@/lib/bridge'

/**
 * 폴더 쓰기 실패 안내. executables는 Windows에서 권한 차단일 때만 채운다(허용 목록에 넣을 두 실행 파일).
 * 경로를 알면 경로, 모르면 이름만. logPath는 같은 경우에 원문 오류가 남는 기록 파일 위치(알 때만).
 */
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

/** 사이드카 오류가 쓰기 차단(write_blocked)이면 안내를, 아니면 null. */
export async function writeHelpFromError(error: unknown): Promise<WriteHelp | null> {
  if (!(error instanceof ApiError) || typeof error.body !== 'object' || error.body === null) return null
  const body = error.body as Record<string, unknown>
  if (body.code !== WRITE_BLOCKED_CODE) return null
  return help(error.message, true, typeof body.executable === 'string' ? body.executable : null)
}

/** 메인이 돌려준 분류된 실패(kind)를 안내로 바꾼다. */
export function writeHelpFromFailure(failure: FolderFailure): Promise<WriteHelp> {
  return help(failure.message, failure.kind === 'write_blocked', null)
}

/**
 * 폴더를 고를 때마다 부른다: 메인(앱 실행 파일)과 사이드카(python) 양쪽으로 시험 파일을 쓰고 지운다.
 * 둘 다 되면 null, 하나라도 안 되면 안내. create는 제안한 기본 폴더를 메인이 먼저 만들게 한다.
 */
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

/** 토스트처럼 글자만 쓸 수 있는 곳의 문구: 안내 + 허용할 실행 파일 이름. */
export function writeHelpText(value: WriteHelp): string {
  if (value.executables.length === 0) return value.message
  const names = value.executables.map((item) => item.slice(Math.max(item.lastIndexOf('\\'), item.lastIndexOf('/')) + 1))
  return `${value.message} 허용할 실행 파일: ${names.join(', ')}`
}
