import { access } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { app, dialog, ipcMain } from 'electron'
import { NOT_BOOTH_FILE_MESSAGE } from '@shared/ipc'
import type { AppContext } from '@main/appContext'
import { ensureBoothExtension, isBoothPath, isProjectWindowState, isSaveProjectOptions, needsOverwriteConfirm, sanitizeFileName, windowTitle } from '@main/projectFile'
import { showTitle } from '@main/titleBar'

const BOOTH_FILTERS = [{ name: 'thebooth 프로젝트', extensions: ['booth'] }]

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

export function registerProjectIpc({ window, closing, folders, openRequests }: AppContext): void {
  ipcMain.handle('project:open-dialog', async (event): Promise<string | null> => {
    window.assertRenderer(event)
    const result = await dialog.showOpenDialog(window.main!, { title: '프로젝트 열기', filters: BOOTH_FILTERS, properties: ['openFile'] })
    const path = result.canceled ? null : (result.filePaths[0] ?? null)
    // 외부 제약: 운영체제 열기 대화상자는 필터 밖 파일(모든 파일 보기)도 고를 수 있다.
    if (path !== null && !isBoothPath(path)) throw new Error(NOT_BOOTH_FILE_MESSAGE)
    return path
  })
  ipcMain.handle('project:save-dialog', async (event, options: unknown): Promise<string | null> => {
    window.assertRenderer(event)
    if (!isSaveProjectOptions(options)) throw new Error('저장 옵션이 올바르지 않습니다.')
    const defaultPath = join(await folders.saveDialogFolder(), ensureBoothExtension(sanitizeFileName(options.defaultName)))
    const result = await dialog.showSaveDialog(window.main!, {
      title: '프로젝트 저장', defaultPath, filters: BOOTH_FILTERS, properties: ['createDirectory', 'showOverwriteConfirmation']
    })
    if (result.canceled || !result.filePath) return null
    const path = ensureBoothExtension(result.filePath)
    if (needsOverwriteConfirm(result.filePath, path, await pathExists(path))) {
      const { response } = await dialog.showMessageBox(window.main!, {
        type: 'warning', message: `${basename(path)}이(가) 이미 있습니다. 바꿀까요?`, buttons: ['바꾸기', '취소'], defaultId: 1, cancelId: 1
      })
      if (response !== 0) return null
    }
    return path
  })
  ipcMain.handle('app:migrating', (event, running: unknown): void => {
    window.assertRenderer(event)
    if (typeof running !== 'boolean') throw new Error('옮기기 상태가 올바르지 않습니다.')
    closing.setMigrating(running)
  })
  ipcMain.handle('project:window', (event, state: unknown): void => {
    window.assertRenderer(event)
    if (state !== null && !isProjectWindowState(state)) throw new Error('프로젝트 창 상태가 올바르지 않습니다.')
    closing.follow(state)
    const main = window.live()
    if (!main) return
    showTitle(main, windowTitle(state))
    if (process.platform === 'darwin') {
      main.setDocumentEdited(state?.dirty ?? false)
      main.setRepresentedFilename(state?.path ?? '')
    }
  })
  ipcMain.handle('project:add-recent', (event, path: unknown): void => {
    window.assertRenderer(event)
    if (typeof path !== 'string' || !isAbsolute(path) || !isBoothPath(path)) throw new Error('.booth 절대 경로가 필요합니다.')
    app.addRecentDocument(path)
  })
  ipcMain.handle('project:close-proceed', (event): void => {
    window.assertRenderer(event)
    closing.proceed()
  })
  ipcMain.handle('project:close-cancel', (event): void => {
    window.assertRenderer(event)
    closing.cancel()
  })
  ipcMain.handle('project:ready', (event): void => {
    window.assertRenderer(event)
    for (const path of openRequests.ready()) window.sendProjectCommand({ type: 'open-path', path })
  })
}
