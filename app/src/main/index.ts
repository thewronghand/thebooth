import { access } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, session, shell, type IpcMainInvokeEvent } from 'electron'
import type { SidecarState } from '@shared/ipc'
import { isOpenFileOptions, isSaveFileOptions } from './fileOptions'
import { SidecarManager } from './sidecar'
import { rendererOrigin } from './sidecarUtils'

let mainWindow: BrowserWindow | undefined
let sidecar: SidecarManager | undefined
let rendererUrl: string | undefined
let quitStarted = false
let cleanupFinished = false

function assertRenderer(event: IpcMainInvokeEvent): void {
  const frame = event.senderFrame
  if (!mainWindow || !rendererUrl || !frame || event.sender !== mainWindow.webContents || frame !== mainWindow.webContents.mainFrame) {
    throw new Error('허용되지 않은 화면의 요청입니다.')
  }
  try {
    if (new URL(frame.url).origin === rendererOrigin(rendererUrl)) return
  } catch {
    // 출처를 확인할 수 없으면 요청을 거부한다.
  }
  throw new Error('허용되지 않은 화면의 요청입니다.')
}

function registerIpc(): void {
  ipcMain.handle('sidecar:get', (event): SidecarState => {
    assertRenderer(event)
    return sidecar?.getState() ?? { status: 'failed', message: '개발 화면 주소를 확인할 수 없습니다.', stderrTail: [] }
  })
  ipcMain.handle('sidecar:restart', async (event): Promise<void> => {
    assertRenderer(event)
    if (!sidecar) throw new Error('처리 엔진을 시작할 수 없습니다.')
    await sidecar.restart()
  })
  ipcMain.handle('file:open', async (event, options: unknown): Promise<string | null> => {
    assertRenderer(event)
    if (!isOpenFileOptions(options)) throw new Error('파일 선택 옵션이 올바르지 않습니다.')
    const result = await dialog.showOpenDialog(mainWindow!, { title: options.title, filters: options.filters, properties: ['openFile'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle('file:save', async (event, options: unknown): Promise<string | null> => {
    assertRenderer(event)
    if (!isSaveFileOptions(options)) throw new Error('파일 저장 옵션이 올바르지 않습니다.')
    const result = await dialog.showSaveDialog(mainWindow!, { title: options.title, defaultPath: options.defaultPath, filters: options.filters })
    return result.canceled ? null : (result.filePath ?? null)
  })
  ipcMain.handle('file:show', async (event, path: string): Promise<void> => {
    assertRenderer(event)
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('절대 경로가 필요합니다.')
    await access(path)
    shell.showItemInFolder(path)
  })
}

async function createWindow(): Promise<void> {
  rendererUrl = process.env.ELECTRON_RENDERER_URL
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 720,
    minHeight: 520,
    title: '더부스',
    webPreferences: {
      preload: join(app.getAppPath(), 'out/preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault())
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  if (rendererUrl) {
    sidecar = new SidecarManager({
      cwd: resolve(app.getAppPath(), '..'),
      rendererUrl,
      onState: (state) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('sidecar:state', state)
      }
    })
    void sidecar.restart().catch((error: unknown) => console.error('[sidecar] 시작 실패', error))
    await mainWindow.loadURL(rendererUrl)
  } else {
    // TODO(2b): 패키징된 앱의 화면 출처와 사이드카 실행 경로를 구성한다.
    await mainWindow.loadFile(join(app.getAppPath(), 'out/renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  registerIpc()
  await createWindow()
}).catch((error: unknown) => {
  console.error('[app] 창을 열지 못했습니다.', error)
  app.quit()
})

app.on('window-all-closed', () => app.quit())
app.on('before-quit', (event) => {
  if (cleanupFinished) return
  event.preventDefault()
  if (quitStarted) return
  quitStarted = true
  void (sidecar?.stop() ?? Promise.resolve()).catch((error: unknown) => {
    console.error('[sidecar] 종료 실패', error)
  }).finally(() => {
    cleanupFinished = true
    app.quit()
  })
})
