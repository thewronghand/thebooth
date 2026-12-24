import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { dirname } from 'node:path'

const MAX_LOG_BYTES = 1024 * 1024

export async function appendLog(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const size = await stat(path).then((stats) => stats.size, () => 0)
  if (size > MAX_LOG_BYTES) await rename(path, `${path}.1`).catch(() => undefined)
  await appendFile(path, text, 'utf8')
}
