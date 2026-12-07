export const WRITE_BLOCKED_CODE = 'write_blocked'
export const WRITE_BLOCKED_WINDOWS = 'Windows 랜섬웨어 방지가 이 폴더에 쓰는 것을 막았을 수 있어요. 다른 위치를 고르거나 Windows 보안에서 thebooth를 허용해 주세요.'
export const WRITE_BLOCKED_OTHER = '이 폴더에 쓸 권한이 없어요. 다른 위치를 고르거나 폴더의 쓰기 권한을 확인해 주세요.'
export const FOLDER_MISSING = '폴더가 없어요. 다른 위치를 골라 주세요.'
export const FOLDER_WRITE_FAILED = '이 폴더에 시험 파일을 쓰지 못했어요. 다른 위치를 골라 주세요.'
export const FOLDER_CREATE_FAILED = '폴더를 만들지 못했어요. 다른 위치를 골라 주세요.'

export type WriteFailureKind = 'write_blocked' | 'missing' | 'failed'

export type FolderFailure = { ok: false; kind: WriteFailureKind; message: string }
export type FolderCheck = { ok: true } | FolderFailure
export type PrepareFolderResult = { ok: true; path: string } | FolderFailure

export function writeBlockedMessage(platform: string): string {
  return platform === 'win32' ? WRITE_BLOCKED_WINDOWS : WRITE_BLOCKED_OTHER
}

// 외부 제약: Windows 랜섬웨어 방지(제어된 폴더 액세스)는 막은 파일 만들기를 ENOENT로 돌려준다.
export function classifyWriteError(error: unknown, platform: string, folderExists: boolean): WriteFailureKind {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  if (code === 'EPERM' || code === 'EACCES') return 'write_blocked'
  if (code === 'ENOENT') {
    if (!folderExists) return 'missing'
    return platform === 'win32' ? 'write_blocked' : 'failed'
  }
  return 'failed'
}

export function failureMessage(kind: WriteFailureKind, platform: string, creating = false): string {
  if (kind === 'write_blocked') return writeBlockedMessage(platform)
  if (kind === 'missing') return FOLDER_MISSING
  return creating ? FOLDER_CREATE_FAILED : FOLDER_WRITE_FAILED
}

export interface FolderSettings {
  projectFolder: string | null
  exportFolder: string | null
}

export interface FolderSettingsState extends FolderSettings {
  suggested: { projectFolder: string; exportFolder: string }
  appExecutable: string
  logPath: string
}
