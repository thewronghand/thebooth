import { ipcMain } from 'electron'
import type { UsageSharing } from '@shared/usageSharing'
import type { AppContext } from '@main/appContext'

export function registerUsageIpc({ window, usage }: AppContext): void {
  ipcMain.handle('usage:get-sharing', async (event): Promise<UsageSharing> => {
    window.assertRenderer(event)
    return usage.sharing()
  })
  ipcMain.handle('usage:set-sharing', async (event, on: unknown): Promise<UsageSharing> => {
    window.assertRenderer(event)
    if (typeof on !== 'boolean') throw new Error('사용 통계 보내기 설정이 올바르지 않습니다.')
    return usage.setConsent(on)
  })
}
