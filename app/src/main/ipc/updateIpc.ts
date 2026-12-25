import { ipcMain } from 'electron'
import type { UpdateState } from '@shared/ipc'
import type { AppContext } from '@main/appContext'

export function registerUpdateIpc(context: AppContext): void {
  const { window } = context
  ipcMain.handle('update:get', (event): UpdateState => {
    window.assertRenderer(event)
    return context.updater?.getState() ?? { status: 'idle' }
  })
  ipcMain.handle('update:check', async (event): Promise<void> => {
    window.assertRenderer(event)
    await context.updater?.check(true)
  })
  ipcMain.handle('update:download', async (event): Promise<void> => {
    window.assertRenderer(event)
    await context.updater?.download()
  })
  ipcMain.handle('update:install', async (event): Promise<void> => {
    window.assertRenderer(event)
    await context.updater?.install()
  })
  ipcMain.handle('update:dismiss', (event): void => {
    window.assertRenderer(event)
    context.updater?.dismiss()
  })
}
