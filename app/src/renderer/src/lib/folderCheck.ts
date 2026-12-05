import { FOLDER_WRITE_FAILED, WRITE_BLOCKED_CODE, WRITE_BLOCKED_OTHER, WRITE_BLOCKED_WINDOWS, type FolderCheck } from '@shared/writeAccess'
import { ApiError, errorMessage, NetworkError, type Api } from '@/lib/api'

/**
 * 폴더 쓰기 실패 안내. executables는 Windows에서 권한 차단일 때만 채운다(허용 목록에 넣을 두 실행 파일).
 * 경로를 알면 경로, 모르면 이름만.
 */
export interface WriteHelp { message: string; executables: string[] }

const APP_EXECUTABLE = 'thebooth.exe'
const PYTHON_EXECUTABLE = 'python.exe (thebooth 런타임)'

async function appExecutable(): Promise<string> {
  try { return (await window.thebooth.getFolderSettings()).appExecutable || APP_EXECUTABLE } catch { return APP_EXECUTABLE }
}

async function help(message: string, blocked: boolean, python: string | null): Promise<WriteHelp> {
  if (!blocked || window.thebooth.platform !== 'win32') return { message, executables: [] }
  return { message, executables: [await appExecutable(), python || PYTHON_EXECUTABLE] }
}

/** 사이드카 오류가 쓰기 차단(write_blocked)이면 안내를, 아니면 null. */
export async function writeHelpFromError(error: unknown): Promise<WriteHelp | null> {
  if (!(error instanceof ApiError) || typeof error.body !== 'object' || error.body === null) return null
  const body = error.body as Record<string, unknown>
  if (body.code !== WRITE_BLOCKED_CODE) return null
  return help(error.message, true, typeof body.executable === 'string' ? body.executable : null)
}

/** 메인 IPC 오류(Electron이 앞에 "Error invoking remote method…"를 붙인다)가 쓰기 차단 문구면 안내를, 아니면 null. */
export async function writeHelpFromMainError(error: unknown): Promise<WriteHelp | null> {
  const text = error instanceof Error ? error.message : ''
  const message = [WRITE_BLOCKED_WINDOWS, WRITE_BLOCKED_OTHER].find((item) => text.includes(item))
  return message ? help(message, true, null) : null
}

/**
 * 폴더를 고를 때마다 부른다: 메인(앱 실행 파일)과 사이드카(python) 양쪽으로 시험 파일을 쓰고 지운다.
 * 둘 다 되면 null, 하나라도 안 되면 안내. create는 제안한 기본 폴더를 메인이 먼저 만들게 한다.
 */
export async function checkFolder(api: Api, path: string, options: { create?: boolean } = {}): Promise<WriteHelp | null> {
  let main: FolderCheck
  try { main = await window.thebooth.probeFolder(path, options) }
  catch { main = { ok: false, kind: 'failed', message: FOLDER_WRITE_FAILED } }
  if (!main.ok) return help(main.message, main.kind === 'write_blocked', null)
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
