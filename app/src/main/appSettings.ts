import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import type { FolderSettings } from '@shared/writeAccess'

/**
 * 앱 설정(userData/settings.json). 지금은 프로젝트 폴더·내보내기 폴더만 둔다.
 * 읽지 못하거나 형식이 틀리면 정하지 않은 것으로 본다(첫 실행 폴더 설정을 다시 보인다).
 */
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

/** 임시 파일에 쓴 뒤 바꿔 끼운다(쓰다 끊겨도 이전 설정이 남게). */
export async function writeFolderSettings(file: string, settings: FolderSettings): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}-${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(settings, null, 2) + '\n')
  await rename(temporary, file)
}

/** 설정 변경 요청 검사: 바꿀 키만, 값은 절대 경로. */
export function isFolderSettingsPatch(value: unknown): value is Partial<FolderSettings> {
  if (typeof value !== 'object' || value === null) return false
  const keys = Object.keys(value)
  return keys.length > 0 && keys.every((key) => (key === 'projectFolder' || key === 'exportFolder') &&
    typeof (value as Record<string, unknown>)[key] === 'string' && isAbsolute((value as Record<string, string>)[key]))
}
