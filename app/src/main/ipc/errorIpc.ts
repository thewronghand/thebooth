import { ipcMain } from 'electron'
import { cleanReport, type ErrorSharing } from '@shared/errorReport'
import type { AppContext } from '@main/appContext'

export function registerErrorIpc({ window, errors, errorDialogs }: AppContext): void {
  ipcMain.handle('errors:report', (event, value: unknown): void => {
    window.assertRenderer(event)
    const report = cleanReport(value)
    if (!report || report.source !== 'renderer') throw new Error('오류 보고 형식이 올바르지 않습니다.')
    errors.record(report)
  })
  ipcMain.handle('errors:copy', async (event): Promise<void> => {
    window.assertRenderer(event)
    await errorDialogs.copyErrorInfo()
  })
  ipcMain.handle('feedback:open', async (event, withErrors: unknown): Promise<void> => {
    window.assertRenderer(event)
    await errorDialogs.openFeedback(withErrors === true)
  })
  ipcMain.handle('errors:get-sharing', async (event): Promise<ErrorSharing> => {
    window.assertRenderer(event)
    return errors.sharing()
  })
  ipcMain.handle('errors:set-sharing', async (event, on: unknown): Promise<ErrorSharing> => {
    window.assertRenderer(event)
    if (typeof on !== 'boolean') throw new Error('오류 정보 보내기 설정이 올바르지 않습니다.')
    return errors.setConsent(on)
  })
}
