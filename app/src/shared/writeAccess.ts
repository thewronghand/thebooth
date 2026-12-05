/**
 * 폴더 쓰기 확인·차단 안내. 메인(Electron fs)과 사이드카(python)가 같은 분류·문구를 쓴다.
 * Windows 랜섬웨어 방지(제어된 폴더 액세스)는 허용 안 된 프로그램이 문서 같은 보호 폴더에 쓰는 것을 막는다.
 * 사이드카 문구는 src/thebooth/write_access.py와 같게 둔다.
 */

/** 사이드카 오류 응답 본문·메인 쓰기 확인 결과의 차단 코드. */
export const WRITE_BLOCKED_CODE = 'write_blocked'
export const WRITE_BLOCKED_WINDOWS = 'Windows 랜섬웨어 방지가 이 폴더에 쓰는 것을 막았을 수 있어요. 다른 위치를 고르거나 Windows 보안에서 thebooth를 허용해 주세요.'
export const WRITE_BLOCKED_OTHER = '이 폴더에 쓸 권한이 없어요. 다른 위치를 고르거나 폴더의 쓰기 권한을 확인해 주세요.'
export const FOLDER_MISSING = '폴더가 없어요. 다른 위치를 골라 주세요.'
export const FOLDER_WRITE_FAILED = '이 폴더에 시험 파일을 쓰지 못했어요. 다른 위치를 골라 주세요.'

export type WriteFailureKind = 'write_blocked' | 'missing' | 'failed'

/** 쓰기 확인 결과. 실패면 사용자 문구와 분류. 원문 오류는 기록 파일에만 남긴다. */
export type FolderCheck = { ok: true } | { ok: false; kind: WriteFailureKind; message: string }

export function writeBlockedMessage(platform: string): string {
  return platform === 'win32' ? WRITE_BLOCKED_WINDOWS : WRITE_BLOCKED_OTHER
}

/**
 * 메인 fs 오류 분류. EPERM·EACCES는 차단. ENOENT는 Windows에서 상위 폴더(쓰려던 폴더)가 있으면 차단(랜섬웨어 방지가
 * 파일 만들기를 ENOENT로 돌려주는 경우), 폴더가 없으면 missing. 그 밖은 failed.
 */
export function classifyWriteError(error: unknown, platform: string, folderExists: boolean): WriteFailureKind {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  if (code === 'EPERM' || code === 'EACCES') return 'write_blocked'
  if (code === 'ENOENT') {
    if (!folderExists) return 'missing'
    return platform === 'win32' ? 'write_blocked' : 'failed'
  }
  return 'failed'
}

export function failureMessage(kind: WriteFailureKind, platform: string): string {
  return kind === 'write_blocked' ? writeBlockedMessage(platform) : kind === 'missing' ? FOLDER_MISSING : FOLDER_WRITE_FAILED
}

/** 앱 설정에 둔 폴더. 정하지 않았으면 null. */
export interface FolderSettings {
  projectFolder: string | null
  exportFolder: string | null
}

export interface FolderSettingsState extends FolderSettings {
  /** 처음 정할 때 제안하는 값(지금까지의 기본 위치 문서/thebooth 기준). */
  suggested: { projectFolder: string; exportFolder: string }
  /** 허용 목록에 넣을 앱 실행 파일(thebooth.exe 등) 경로. */
  appExecutable: string
  /** 쓰기 실패 기록 파일 경로(메인·사이드카가 같이 쓴다). */
  logPath: string
}
