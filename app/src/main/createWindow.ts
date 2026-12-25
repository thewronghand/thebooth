import { join } from 'node:path'
import { app, BrowserWindow, screen } from 'electron'
import { reportFailure } from '@shared/reportFailure'
import { resetForRenderer, type AppContext } from './appContext'
import { PACKAGED_RENDERER_URL } from './rendererProtocol'
import { createSplash } from './splash'
import { reportWindow, TITLE_BAR_OPTIONS } from './titleBar'
import { LAYOUT_SPECS, WindowLayoutController } from './windowLayout'

function openSplash({ window, closing }: AppContext): void {
  const splash = createSplash(app.getVersion(), screen.getPrimaryDisplay().workArea)
  window.splash = splash
  splash.on('closed', () => {
    if (window.splash === splash) window.splash = undefined
    if (!closing.quitStarted && window.live()) window.layout?.reveal()
  })
}

function openMainWindow(devIcon: string | undefined): BrowserWindow {
  const initial = LAYOUT_SPECS.setup
  return new BrowserWindow({
    width: initial.width,
    height: initial.height,
    minWidth: initial.minWidth,
    minHeight: initial.minHeight,
    resizable: initial.resizable,
    maximizable: initial.resizable,
    fullscreenable: initial.resizable,
    show: false,
    title: 'thebooth',
    ...TITLE_BAR_OPTIONS,
    ...(devIcon && process.platform !== 'darwin' ? { icon: devIcon } : {}),
    webPreferences: {
      preload: join(app.getAppPath(), 'out/preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
}

function watchWindow(win: BrowserWindow, context: AppContext): void {
  const { window, closing, errors, errorDialogs } = context
  const revealWindow = () => { if (!win.isDestroyed()) window.layout?.reveal() }
  const reset = () => resetForRenderer(context)
  win.webContents.on('did-fail-load', revealWindow)
  win.webContents.on('render-process-gone', (_event, details) => {
    revealWindow()
    if (details.reason === 'clean-exit' || closing.quitStarted || win.isDestroyed()) return
    errors.record({ source: 'renderer', level: 'error', kind: 'RendererGone', code: details.reason, note: null, frames: [] })
    void errorDialogs.offerReload(win)
  })
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  // 외부 제약: Electron은 창 제목을 문서 <title>로 바꾼다.
  win.on('page-title-updated', (event) => event.preventDefault())
  win.on('close', (event) => {
    if (!closing.quitStarted && closing.intercept('close')) event.preventDefault()
  })
  win.webContents.on('did-start-loading', reset)
  win.webContents.on('render-process-gone', reset)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
}

export async function createWindow(context: AppContext): Promise<void> {
  const { window, engine } = context
  const developmentUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
  window.rendererUrl = developmentUrl
  const devIcon = app.isPackaged ? undefined : join(app.getAppPath(), 'build/icon.png')
  if (devIcon && process.platform === 'darwin') app.dock?.setIcon(devIcon)
  openSplash(context)
  const win = openMainWindow(devIcon)
  window.main = win
  reportWindow(win)
  window.layout = new WindowLayoutController(win, (bounds) => screen.getDisplayMatching(bounds).workArea, () => window.closeSplash())
  watchWindow(win, context)
  if (developmentUrl) {
    void engine.startDevelopment(developmentUrl).catch((error: unknown) => reportFailure('[sidecar] 시작 실패', error))
    await win.loadURL(developmentUrl)
  } else {
    window.rendererUrl = PACKAGED_RENDERER_URL
    void engine.startPackaged().catch((error: unknown) => reportFailure('[runtime] 시작 실패', error))
    await win.loadURL(PACKAGED_RENDERER_URL)
  }
}
