import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'

export async function readRecord(path: string): Promise<{ exists: boolean; value: unknown }> {
  try {
    const raw = await readFile(path, 'utf8')
    try { return { exists: true, value: JSON.parse(raw) as unknown } }
    catch { return { exists: true, value: null } }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { exists: false, value: null }
    throw error
  }
}

export async function writeRecord(path: string, value: unknown, signal?: AbortSignal): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
    signal?.throwIfAborted()
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}
