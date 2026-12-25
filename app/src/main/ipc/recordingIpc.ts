import { ipcMain } from 'electron'
import { isRecordingId } from '@shared/recording'
import type { AppContext } from '@main/appContext'
import { isRecordingPart } from '@main/recordings'

export function registerRecordingIpc({ window, recordings }: AppContext): void {
  ipcMain.handle('recording:start', async (event): Promise<string> => {
    window.assertRenderer(event)
    return recordings.create()
  })
  ipcMain.handle('recording:append', async (event, id: unknown, part: unknown): Promise<void> => {
    window.assertRenderer(event)
    if (!isRecordingId(id) || !isRecordingPart(part)) throw new Error('녹음 조각이 올바르지 않습니다.')
    await recordings.append(id, part)
  })
  ipcMain.handle('recording:discard', async (event, id: unknown): Promise<void> => {
    window.assertRenderer(event)
    if (!isRecordingId(id)) throw new Error('녹음 이름이 올바르지 않습니다.')
    await recordings.discard(id)
  })
}
