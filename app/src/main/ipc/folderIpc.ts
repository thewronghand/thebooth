import { mkdir } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { ipcMain } from 'electron'
import type { FolderCheck, FolderSettingsState } from '@shared/ipc'
import { FOLDER_MISSING, type PrepareFolderResult } from '@shared/writeAccess'
import type { AppContext } from '@main/appContext'
import { isFolderSettingsPatch } from '@main/appSettings'
import { isDirectory } from '@main/projectFolders'
import { classifyCreateFailure, logWriteFailure, probeFolder } from '@main/writeProbe'

export function registerFolderIpc({ window, folders }: AppContext): void {
  ipcMain.handle('project:default-folder', async (event): Promise<string> => {
    window.assertRenderer(event)
    return folders.projectFolder()
  })
  ipcMain.handle('folders:get', async (event): Promise<FolderSettingsState> => {
    window.assertRenderer(event)
    return folders.state()
  })
  ipcMain.handle('folders:set', async (event, patch: unknown): Promise<FolderSettingsState> => {
    window.assertRenderer(event)
    if (!isFolderSettingsPatch(patch)) throw new Error('폴더 설정이 올바르지 않습니다.')
    for (const path of Object.values(patch)) {
      if (!path || !await isDirectory(path)) throw new Error('폴더가 없습니다.')
    }
    await folders.update(patch)
    return folders.state()
  })
  ipcMain.handle('folder:probe', async (event, path: unknown, options: unknown): Promise<FolderCheck> => {
    window.assertRenderer(event)
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('폴더 절대 경로가 필요합니다.')
    const wantsCreate = typeof options === 'object' && options !== null && 'create' in options && options.create === true
    const create = wantsCreate && [folders.projectHome, folders.exportHome].some((folder) => resolve(folder) === resolve(path))
    return probeFolder(path, process.platform, { create, onFailure: (error) => void logWriteFailure(folders.writeLogPath, 'probe', path, error) })
  })
  // 외부 제약: ipcMain.handle에서 던진 오류는 메시지 문자열만 렌더러로 건너간다.
  ipcMain.handle('project:prepare-folder', async (event, path: unknown): Promise<PrepareFolderResult> => {
    window.assertRenderer(event)
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('폴더 절대 경로가 필요합니다.')
    if (resolve(path) === resolve(folders.projectHome)) {
      try {
        await mkdir(path, { recursive: true })
      } catch (error) {
        void logWriteFailure(folders.writeLogPath, 'migrate-prepare', path, error)
        return classifyCreateFailure(error, path, process.platform)
      }
    }
    if (!await isDirectory(path)) return { ok: false, kind: 'missing', message: FOLDER_MISSING }
    return { ok: true, path }
  })
}
