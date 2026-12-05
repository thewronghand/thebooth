import { access, lstat, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, nativeImage, net, protocol, session, shell, type IpcMainInvokeEvent } from 'electron'
import type { RuntimeState, SidecarState } from '@shared/ipc'
import { alignmentLogPath, cacheRoot, dataRoot, deletedSongPath, electronDataPath, platformdirsEnv } from './dataPaths'
import { isOpenFileOptions } from './fileOptions'
import { songBackground } from './songBackground'
import { isWithinRendererRoot, PACKAGED_RENDERER_URL, rendererFilePath } from './rendererProtocol'
import { RuntimeManager } from './runtime'
import { packagedSidecarLaunch } from './runtimeConfig'
import { SidecarManager } from './sidecar'
import { rendererOrigin } from './sidecarUtils'

app.setName('thebooth')
app.setPath('userData', electronDataPath(process.platform, process.env, app.getPath('home')))
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])

let mainWindow: BrowserWindow | undefined
let sidecar: SidecarManager | undefined
let stoppingSidecar: Promise<void> | undefined
let runtime: RuntimeManager | undefined
let runtimeOperation: Promise<void> | undefined
let rendererUrl: string | undefined
let quitStarted = false
let cleanupFinished = false

function assertRenderer(event: IpcMainInvokeEvent): void {
  const frame = event.senderFrame
  if (!mainWindow || !rendererUrl || !frame || event.sender !== mainWindow.webContents || frame !== mainWindow.webContents.mainFrame) {
    throw new Error('허용되지 않은 화면의 요청입니다.')
  }
  try {
    if (rendererOrigin(frame.url) === rendererOrigin(rendererUrl)) return
  } catch {
    // 출처를 확인할 수 없으면 요청을 거부한다.
  }
  throw new Error('허용되지 않은 화면의 요청입니다.')
}

function registerIpc(): void {
  ipcMain.handle('runtime:get', (event): RuntimeState => {
    assertRenderer(event)
    return runtime?.getState() ?? { status: 'ready', variant: 'development' }
  })
  ipcMain.handle('runtime:retry', async (event): Promise<void> => {
    assertRenderer(event)
    if (quitStarted || !runtime) return
    if (runtimeOperation) await runtimeOperation
    if (quitStarted) return
    if (runtime.getState().status !== 'ready') await startRuntime()
  })
  ipcMain.handle('runtime:cancel', async (event): Promise<void> => {
    assertRenderer(event)
    await runtime?.cancel()
  })
  ipcMain.handle('runtime:rebuild', async (event): Promise<void> => {
    assertRenderer(event)
    if (runtimeOperation) await runtimeOperation
    if (quitStarted) return
    const previous = sidecar
    const status = previous?.getState().status
    if (!runtime || runtime.getState().status !== 'ready' || !previous || (status !== 'failed' && status !== 'exited')) {
      throw new Error('실행 환경을 다시 구성할 수 없습니다.')
    }
    sidecar = undefined
    sidecarStateChanged({ status: 'starting' })
    const stopping = previous.stop()
    stoppingSidecar = stopping
    try {
      await stopping
    } catch (error) {
      if (!quitStarted) {
        sidecar = previous
        sidecarStateChanged(previous.getState())
      }
      throw error
    } finally {
      if (stoppingSidecar === stopping) stoppingSidecar = undefined
    }
    if (!quitStarted) await startRuntime(true)
  })
  ipcMain.handle('sidecar:get', (event): SidecarState => {
    assertRenderer(event)
    return sidecar?.getState() ?? { status: 'starting' }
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
  ipcMain.handle('file:show', async (event, path: string): Promise<void> => {
    assertRenderer(event)
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('절대 경로가 필요합니다.')
    await access(path)
    shell.showItemInFolder(path)
  })
  ipcMain.handle('alignment-log:show', async (event, value: unknown): Promise<void> => {
    assertRenderer(event)
    const path = alignmentLogPath(process.platform, process.env, app.getPath('home'), value)
    const [info, actualPath, actualFolder] = await Promise.all([lstat(path), realpath(path), realpath(dirname(path))])
    if (!info.isFile() || info.isSymbolicLink() || dirname(actualPath) !== actualFolder) throw new Error('정렬 기록 경로가 올바르지 않습니다.')
    shell.showItemInFolder(actualPath)
  })
  ipcMain.handle('folder:open', async (event): Promise<string | null> => {
    assertRenderer(event)
    const result = await dialog.showOpenDialog(mainWindow!, { title: '저장 폴더 선택', properties: ['openDirectory', 'createDirectory'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle('song:background', async (event, id: unknown): Promise<string | null> => {
    assertRenderer(event)
    return songBackground(dataRoot(process.platform, process.env, app.getPath('home')), id, (data) => nativeImage.createFromBuffer(data))
  })
  ipcMain.handle('song:trash', async (event, id: unknown): Promise<void> => {
    assertRenderer(event)
    const path = deletedSongPath(process.platform, process.env, app.getPath('home'), id)
    const parent = dirname(path)
    const [info, parentInfo, actualPath, actualParent] = await Promise.all([
      lstat(path), lstat(parent), realpath(path), realpath(parent)
    ])
    if (!info.isDirectory() || info.isSymbolicLink() || !parentInfo.isDirectory() || parentInfo.isSymbolicLink() || dirname(actualPath) !== actualParent) throw new Error('삭제할 곡 폴더가 없습니다.')
    await shell.trashItem(path)
  })
}

function sidecarStateChanged(state: SidecarState): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('sidecar:state', state)
}

function startRuntime(force = false): Promise<void> {
  if (quitStarted) return Promise.resolve()
  if (runtimeOperation) return runtimeOperation
  const manager = runtime
  if (!manager || !rendererUrl) return Promise.resolve()
  const url = rendererUrl
  const operation = (async () => {
    await manager.start(force)
    if (quitStarted || manager.getState().status !== 'ready') return
    const engine = new SidecarManager({
      launch: packagedSidecarLaunch(manager.paths, manager.env), rendererUrl: url,
      startupTimeoutMs: 120_000, onState: (state) => { if (sidecar === engine) sidecarStateChanged(state) }
    })
    sidecar = engine
    await engine.restart()
  })().finally(() => { if (runtimeOperation === operation) runtimeOperation = undefined })
  runtimeOperation = operation
  return operation
}

async function createWindow(): Promise<void> {
  rendererUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
  // 패키지 앱은 electron-builder가 넣은 아이콘을 쓰고, 개발 모드만 build/icon.png 를 직접 지정한다
  const devIcon = app.isPackaged ? undefined : join(app.getAppPath(), 'build/icon.png')
  if (devIcon && process.platform === 'darwin') app.dock?.setIcon(devIcon)
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 720,
    minHeight: 520,
    title: 'thebooth',
    ...(devIcon && process.platform !== 'darwin' ? { icon: devIcon } : {}),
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
    const engine = new SidecarManager({
      launch: { command: 'uv', args: ['run', 'thebooth', 'serve', '--port', '0'], cwd: resolve(app.getAppPath(), '..'), env: platformdirsEnv(process.platform, dataRoot(process.platform, process.env, app.getPath('home'))) },
      rendererUrl,
      onState: (state) => { if (sidecar === engine) sidecarStateChanged(state) }
    })
    sidecar = engine
    void engine.restart().catch((error: unknown) => console.error('[sidecar] 시작 실패', error))
    await mainWindow.loadURL(rendererUrl)
  } else {
    rendererUrl = PACKAGED_RENDERER_URL
    runtime = new RuntimeManager({
      platform: process.platform,
      data: dataRoot(process.platform, process.env, app.getPath('home')),
      cache: cacheRoot(process.platform, process.env, app.getPath('home')),
      resources: process.resourcesPath,
      env: process.env,
      onState: (state) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('runtime:state', state)
      }
    })
    void startRuntime().catch((error: unknown) => console.error('[runtime] 시작 실패', error))
    await mainWindow.loadURL(rendererUrl)
  }
}

const hasInstanceLock = app.requestSingleInstanceLock()
if (!hasInstanceLock) app.quit()
app.on('second-instance', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

if (hasInstanceLock) void app.whenReady().then(async () => {
  const rendererRoot = join(app.getAppPath(), 'out/renderer')
  protocol.handle('app', async (request) => {
    const path = rendererFilePath(request.url, rendererRoot)
    if (!path || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 })
    try {
      const [root, file, info] = await Promise.all([realpath(rendererRoot), realpath(path), stat(path)])
      if (!info.isFile() || !isWithinRendererRoot(root, file)) return new Response(null, { status: 404 })
      return await net.fetch(pathToFileURL(file).toString(), { method: request.method })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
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
  void Promise.allSettled([runtime?.cancel(), sidecar?.stop(), stoppingSidecar]).then((results) => {
    for (const result of results) {
      if (result.status === 'rejected') console.error('[app] 프로세스 종료 실패', result.reason)
    }
  }).finally(() => {
    cleanupFinished = true
    app.quit()
  })
})
