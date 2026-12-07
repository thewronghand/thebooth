import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import type { FolderSettings } from '@shared/writeAccess'

export function parseFolderSettings(value: unknown): FolderSettings {
  const folder = (key: string): string | null => {
    if (typeof value !== 'object' || value === null || !(key in value)) return null
    const item: unknown = (value as Record<string, unknown>)[key]
    return typeof item === 'string' && isAbsolute(item) ? item : null
  }
  return { projectFolder: folder('projectFolder'), exportFolder: folder('exportFolder') }
}

export async function readFolderSettings(file: string): Promise<FolderSettings> {
  try {
    return parseFolderSettings(JSON.parse(await readFile(file, 'utf8')))
  } catch {
    return { projectFolder: null, exportFolder: null }
  }
}

export async function writeFolderSettings(file: string, settings: FolderSettings): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}-${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(settings, null, 2) + '\n')
  await rename(temporary, file)
}

export function isFolderSettingsPatch(value: unknown): value is Partial<FolderSettings> {
  if (typeof value !== 'object' || value === null) return false
  const keys = Object.keys(value)
  return keys.length > 0 && keys.every((key) => (key === 'projectFolder' || key === 'exportFolder') &&
    typeof (value as Record<string, unknown>)[key] === 'string' && isAbsolute((value as Record<string, string>)[key]))
}
