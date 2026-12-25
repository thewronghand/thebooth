import { ipcMain, Menu } from 'electron'
import { isAppIconTheme } from '@shared/dotIcon'
import { isFittedLayout } from '@shared/ipc'
import { isWindowColors } from '@shared/titleBar'
import { resetForRenderer, type AppContext } from '@main/appContext'
import { openAppMenu, paintWindow } from '@main/titleBar'
import { isWindowLayout } from '@main/windowLayout'

export function registerWindowIpc(context: AppContext): void {
  const { window, appIcon } = context
  ipcMain.handle('window:screen-lost', (event): void => {
    window.assertRenderer(event)
    resetForRenderer(context)
  })
  ipcMain.handle('window:reload', (event): void => {
    window.assertRenderer(event)
    window.main?.webContents.reload()
  })
  ipcMain.handle('window:close', (event): void => {
    window.assertRenderer(event)
    window.live()?.close()
  })
  ipcMain.handle('app:icon', (event, theme: unknown): void => {
    window.assertRenderer(event)
    if (!isAppIconTheme(theme)) throw new Error('앱 아이콘 테마가 올바르지 않습니다.')
    appIcon.choose(theme)
  })
  ipcMain.handle('window:colors', (event, colors: unknown): void => {
    window.assertRenderer(event)
    if (!isWindowColors(colors)) throw new Error('창 색이 올바르지 않습니다.')
    const main = window.live()
    if (main) paintWindow(main, process.platform, colors)
  })
  ipcMain.handle('window:menu', (event): void => {
    window.assertRenderer(event)
    const main = window.live()
    if (main) openAppMenu(Menu.getApplicationMenu(), main)
  })
  ipcMain.handle('window:layout', (event, layout: unknown): void => {
    window.assertRenderer(event)
    if (!isWindowLayout(layout)) throw new Error('창 배치가 올바르지 않습니다.')
    window.layout?.apply(layout)
  })
  ipcMain.handle('window:fit', (event, layout: unknown, contentHeight: unknown): void => {
    window.assertRenderer(event)
    if (!isFittedLayout(layout) || typeof contentHeight !== 'number' || !Number.isFinite(contentHeight) || contentHeight <= 0) throw new Error('창 높이 요청이 올바르지 않습니다.')
    window.layout?.fit(layout, contentHeight * event.sender.getZoomFactor())
  })
}
