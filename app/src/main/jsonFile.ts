import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export async function readJsonObject(path: string): Promise<Record<string, unknown> | null> {
  const value: unknown = await readFile(path, 'utf8').then((text) => JSON.parse(text) as unknown).catch(() => null)
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : null
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}-${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n')
  await rename(temporary, path)
}
