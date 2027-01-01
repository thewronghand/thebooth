import type { BrowserWindowConstructorOptions } from 'electron'
import type { WindowColors } from '@shared/titleBar'

export const TITLE_BAR_HEIGHT = 32

export const TITLE_BAR_OPTIONS = {
  titleBarStyle: 'hidden',
  titleBarOverlay: { height: TITLE_BAR_HEIGHT }
} as const satisfies BrowserWindowConstructorOptions

interface ColorTarget {
  setBackgroundColor(color: string): void
  setTitleBarOverlay(options: { color: string; symbolColor: string }): void
}

export function paintWindow(target: ColorTarget, platform: NodeJS.Platform, { surface, titleBar, titleBarText }: WindowColors): void {
  target.setBackgroundColor(surface)
  // 외부 제약: Electron의 setTitleBarOverlay는 macOS에 없다.
  if (platform !== 'darwin') target.setTitleBarOverlay({ color: titleBar, symbolColor: titleBarText })
}

interface TitledWindow {
  setTitle(title: string): void
  webContents: { send(channel: string, title: string): void }
}

export function showTitle(window: TitledWindow, title: string): void {
  window.setTitle(title)
  window.webContents.send('window:title', title)
}

interface ReportedWindow {
  getTitle(): string
  isFullScreen(): boolean
  on(event: 'enter-full-screen' | 'leave-full-screen', listener: () => void): unknown
  webContents: { on(event: 'did-finish-load', listener: () => void): unknown; send(channel: string, value: boolean | string): void }
}

export function reportWindow(source: ReportedWindow): void {
  const send = (on: boolean) => source.webContents.send('window:full-screen', on)
  source.on('enter-full-screen', () => send(true))
  source.on('leave-full-screen', () => send(false))
  source.webContents.on('did-finish-load', () => {
    send(source.isFullScreen())
    source.webContents.send('window:title', source.getTitle())
  })
}

export function openAppMenu<Window>(menu: { popup(options: { window: Window; x: number; y: number }): void } | null, window: Window): void {
  menu?.popup({ window, x: 0, y: TITLE_BAR_HEIGHT })
}
