import { ipcMain } from 'electron'
import type { AppContext } from '@main/appContext'
import { isPracticeFilePath } from '@main/phoneSender'

export function registerPhoneIpc({ window, closing, phoneSender, phoneAppShare }: AppContext): void {
  ipcMain.handle('phone-send:start', async (event, path: unknown): Promise<void> => {
    window.assertRenderer(event)
    if (!isPracticeFilePath(path)) throw new Error('폰용 연습 파일 절대 경로가 필요합니다.')
    if (!closing.quitStarted) await phoneSender.start(path)
  })
  ipcMain.handle('phone-send:stop', (event): void => {
    window.assertRenderer(event)
    phoneSender.stop()
  })
  ipcMain.handle('phone-app:start', async (event): Promise<void> => {
    window.assertRenderer(event)
    if (!closing.quitStarted) await phoneAppShare.start()
  })
  ipcMain.handle('phone-app:stop', (event): void => {
    window.assertRenderer(event)
    phoneAppShare.stop()
  })
}
