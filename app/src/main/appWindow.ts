import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { ProjectCommand } from '@shared/ipc'
import { sameOrigin } from './permissions'
import type { WindowLayoutController } from './windowLayout'

export class AppWindow {
  main: BrowserWindow | undefined
  splash: BrowserWindow | undefined
  layout: WindowLayoutController | undefined
  rendererUrl: string | undefined

  live(): BrowserWindow | undefined {
    return this.main && !this.main.isDestroyed() ? this.main : undefined
  }

  send(channel: string, value: unknown): void {
    this.live()?.webContents.send(channel, value)
  }

  sendProjectCommand(command: ProjectCommand): void {
    this.send('project:command', command)
  }

  assertRenderer(event: IpcMainInvokeEvent): void {
    const frame = event.senderFrame
    if (!this.main || !this.rendererUrl || !frame || event.sender !== this.main.webContents || frame !== this.main.webContents.mainFrame || !sameOrigin(frame.url, this.rendererUrl)) {
      throw new Error('허용되지 않은 화면의 요청입니다.')
    }
  }

  closeSplash(): void {
    if (this.splash && !this.splash.isDestroyed()) this.splash.close()
    this.splash = undefined
  }

  bringToFront(): void {
    const main = this.live()
    if (main?.isVisible()) {
      if (main.isMinimized()) main.restore()
      main.focus()
    } else if (this.splash && !this.splash.isDestroyed()) this.splash.focus()
    else if (main) this.layout?.reveal()
  }
}
