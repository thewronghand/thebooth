import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { classifyWriteError, failureMessage, type FolderCheck, type FolderFailure } from '@shared/writeAccess'

export interface ProbeFs {
  stat: typeof stat
  writeFile: typeof writeFile
  unlink: typeof unlink
  mkdir: typeof mkdir
}

const realFs: ProbeFs = { stat, writeFile, unlink, mkdir }

async function isDirectory(fs: ProbeFs, path: string): Promise<boolean> {
  try { return (await fs.stat(path)).isDirectory() } catch { return false }
}

/** path 또는 그 위로 가장 가까운 있는 폴더. 루트까지 없으면 null. */
export async function nearestExistingFolder(path: string, fs: ProbeFs = realFs): Promise<string | null> {
  let current = path
  for (;;) {
    if (await isDirectory(fs, current)) return current
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

/**
 * 폴더 만들기(mkdir recursive) 실패 분류. 만들려던 폴더는 아직 없으므로 가장 가까운 있는 상위 폴더를 기준으로 본다
 * (Windows 랜섬웨어 방지가 문서\thebooth 만들기를 ENOENT로 막는 경우를 missing이 아닌 차단으로).
 */
export async function classifyCreateFailure(error: unknown, folder: string, platform: string, fs: ProbeFs = realFs): Promise<FolderFailure> {
  const kind = classifyWriteError(error, platform, await nearestExistingFolder(folder, fs) !== null)
  return { ok: false, kind, message: failureMessage(kind, platform, true) }
}

/**
 * 메인 프로세스(앱 실행 파일)로 폴더에 시험 파일을 만들고 지운다.
 * create면 폴더가 없을 때 먼저 만든다(제안한 기본 폴더에만 쓴다). 실패는 onFailure로 원문을 넘기고 분류한 문구를 돌려준다.
 */
export async function probeFolder(folder: string, platform: string, options: { create?: boolean; onFailure?: (error: unknown) => void; fs?: ProbeFs } = {}): Promise<FolderCheck> {
  const fs = options.fs ?? realFs
  const fail = async (error: unknown): Promise<FolderCheck> => {
    options.onFailure?.(error)
    const kind = classifyWriteError(error, platform, await isDirectory(fs, folder))
    return { ok: false, kind, message: failureMessage(kind, platform) }
  }
  if (options.create) {
    try { await fs.mkdir(folder, { recursive: true }) } catch (error) {
      options.onFailure?.(error)
      return classifyCreateFailure(error, folder, platform, fs)
    }
  }
  if (!await isDirectory(fs, folder)) {
    options.onFailure?.(new Error('폴더가 없습니다.'))
    return { ok: false, kind: 'missing', message: failureMessage('missing', platform) }
  }
  const file = join(folder, `.thebooth-probe-${randomUUID()}.tmp`)
  try {
    await fs.writeFile(file, '', { flag: 'wx' })
  } catch (error) { return fail(error) }
  // 쓰기는 됐으니 폴더는 쓸 수 있다. 지우기 실패(백신·색인이 잠깐 붙잡는 경우 등)는 몇 번 다시 지워 보고 기록만 남긴다.
  await removeProbeFile(fs, file, options.onFailure)
  return { ok: true }
}

const CLEANUP_ATTEMPTS = 3
const CLEANUP_DELAY_MS = 50

async function removeProbeFile(fs: ProbeFs, file: string, onFailure?: (error: unknown) => void): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try { await fs.unlink(file); return } catch (error) {
      if (attempt >= CLEANUP_ATTEMPTS) { onFailure?.(error); return }
    }
    await new Promise((resolve) => setTimeout(resolve, CLEANUP_DELAY_MS))
  }
}

const MAX_LOG_BYTES = 1024 * 1024

/** 쓰기 실패를 기록 파일에 한 줄 남긴다(사이드카와 같은 파일). 기록 실패는 무시한다. */
export async function logWriteFailure(logPath: string, action: string, path: string, error: unknown): Promise<void> {
  try {
    await mkdir(dirname(logPath), { recursive: true })
    try { if ((await stat(logPath)).size > MAX_LOG_BYTES) await rename(logPath, `${logPath}.1`) } catch { /* 없으면 새로 만든다 */ }
    const detail = error instanceof Error ? `${'code' in error && typeof error.code === 'string' ? `${error.code} ` : ''}${error.name}: ${error.message}` : String(error)
    await appendFile(logPath, `${new Date().toISOString()} [main] ${action} ${path} :: ${detail.replace(/\s*\n\s*/g, ' ')}\n`, 'utf8')
  } catch (logError) {
    console.error('[write] 기록 실패', logError)
  }
}
