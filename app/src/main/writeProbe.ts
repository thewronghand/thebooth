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

export async function nearestExistingFolder(path: string, fs: ProbeFs = realFs): Promise<string | null> {
  let current = path
  for (;;) {
    if (await isDirectory(fs, current)) return current
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

// 외부 제약: Windows 랜섬웨어 방지(제어된 폴더 액세스)는 막은 폴더 만들기를 ENOENT로 돌려준다.
export async function classifyCreateFailure(error: unknown, folder: string, platform: string, fs: ProbeFs = realFs): Promise<FolderFailure> {
  const kind = classifyWriteError(error, platform, await nearestExistingFolder(folder, fs) !== null)
  return { ok: false, kind, message: failureMessage(kind, platform, true) }
}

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

export async function logWriteFailure(logPath: string, action: string, path: string, error: unknown): Promise<void> {
  try {
    await mkdir(dirname(logPath), { recursive: true })
    const size = await stat(logPath).then((stats) => stats.size, () => 0)
    if (size > MAX_LOG_BYTES) await rename(logPath, `${logPath}.1`).catch(() => undefined)
    const detail = error instanceof Error ? `${'code' in error && typeof error.code === 'string' ? `${error.code} ` : ''}${error.name}: ${error.message}` : String(error)
    await appendFile(logPath, `${new Date().toISOString()} [main] ${action} ${path} :: ${detail.replace(/\s*\n\s*/g, ' ')}\n`, 'utf8')
  } catch (logError) {
    console.error('[write] 기록 실패', logError)
  }
}
