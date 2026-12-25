import { access, lstat, realpath } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { app, dialog, ipcMain, nativeImage, shell } from 'electron'
import type { AppContext } from '@main/appContext'
import { alignmentLogPath, dataRoot, deletedSongPath } from '@main/dataPaths'
import { externalUrl } from '@main/externalUrl'
import { isOpenFileOptions } from '@main/fileOptions'
import { songBackground } from '@main/songBackground'

export function registerFileIpc({ window }: AppContext): void {
  ipcMain.handle('file:open', async (event, options: unknown): Promise<string | null> => {
    window.assertRenderer(event)
    if (!isOpenFileOptions(options)) throw new Error('파일 선택 옵션이 올바르지 않습니다.')
    const result = await dialog.showOpenDialog(window.main!, { title: options.title, filters: options.filters, properties: ['openFile'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle('file:show', async (event, path: string): Promise<void> => {
    window.assertRenderer(event)
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('절대 경로가 필요합니다.')
    await access(path)
    shell.showItemInFolder(path)
  })
  ipcMain.handle('folder:open', async (event): Promise<string | null> => {
    window.assertRenderer(event)
    const result = await dialog.showOpenDialog(window.main!, { title: '저장 폴더 선택', properties: ['openDirectory', 'createDirectory'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle('alignment-log:show', async (event, value: unknown): Promise<void> => {
    window.assertRenderer(event)
    const path = alignmentLogPath(process.platform, process.env, app.getPath('home'), value)
    const [info, actualPath, actualFolder] = await Promise.all([lstat(path), realpath(path), realpath(dirname(path))])
    if (!info.isFile() || info.isSymbolicLink() || dirname(actualPath) !== actualFolder) throw new Error('정렬 기록 경로가 올바르지 않습니다.')
    shell.showItemInFolder(actualPath)
  })
  ipcMain.handle('shell:open-external', async (event, value: unknown): Promise<void> => {
    window.assertRenderer(event)
    const url = externalUrl(value)
    if (!url) throw new Error('https 주소만 열 수 있습니다.')
    await shell.openExternal(url)
  })
  ipcMain.handle('song:background', async (event, id: unknown): Promise<string | null> => {
    window.assertRenderer(event)
    return songBackground(dataRoot(process.platform, process.env, app.getPath('home')), id, (data) => nativeImage.createFromBuffer(data))
  })
  ipcMain.handle('song:trash', async (event, id: unknown): Promise<void> => {
    window.assertRenderer(event)
    const path = deletedSongPath(process.platform, process.env, app.getPath('home'), id)
    const parent = dirname(path)
    const [info, parentInfo, actualPath, actualParent] = await Promise.all([
      lstat(path), lstat(parent), realpath(path), realpath(parent)
    ])
    if (!info.isDirectory() || info.isSymbolicLink() || !parentInfo.isDirectory() || parentInfo.isSymbolicLink() || dirname(actualPath) !== actualParent) throw new Error('삭제할 곡 폴더가 없습니다.')
    await shell.trashItem(path)
  })
}
