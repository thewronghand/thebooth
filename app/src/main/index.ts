import { access, lstat, mkdir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, protocol, session, shell, type IpcMainInvokeEvent } from 'electron'
import { NOT_BOOTH_FILE_MESSAGE, runtimeVariantChoices, type CloseReason, type FolderCheck, type FolderSettingsState, type ProjectCommand, type RuntimeReconfigureResult, type RuntimeState, type RuntimeVariant, type SidecarState } from '@shared/ipc'
import { FOLDER_MISSING, type FolderSettings, type PrepareFolderResult } from '@shared/writeAccess'
import { appMenuTemplate } from './appMenu'
import { isFolderSettingsPatch, readFolderSettings, writeFolderSettings } from './appSettings'
import { CloseGuard } from './closeGuard'
import { alignmentLogPath, cacheRoot, dataRoot, deletedSongPath, electronDataPath, platformdirsEnv, writeFailureLogPath } from './dataPaths'
import { externalUrl } from './externalUrl'
import { isOpenFileOptions } from './fileOptions'
import { boothPathsFromArgv, closeGuardDirty, ensureBoothExtension, isBoothPath, isProjectWindowState, isSaveProjectOptions, needsOverwriteConfirm, OpenRequestQueue, sanitizeFileName, windowTitle } from './projectFile'
import { songBackground } from './songBackground'
import { isWithinRendererRoot, PACKAGED_RENDERER_URL, rendererFilePath } from './rendererProtocol'
import { RuntimeManager } from './runtime'
import { packagedSidecarLaunch } from './runtimeConfig'
import { SidecarManager } from './sidecar'
import { activeJobsRefusal } from './sidecarJobs'
import { rendererOrigin } from './sidecarUtils'
import { classifyCreateFailure, logWriteFailure, probeFolder } from './writeProbe'

app.setName('thebooth')
app.setPath('userData', electronDataPath(process.platform, process.env, app.getPath('home')))
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])

let mainWindow: BrowserWindow | undefined
let sidecar: SidecarManager | undefined
let stoppingSidecar: Promise<void> | undefined
let runtime: RuntimeManager | undefined
let runtimeOperation: Promise<void> | undefined
/** runtime:reconfigure를 처리하는 중인지(재진입 거부). */
let reconfiguring = false
let rendererUrl: string | undefined
let quitStarted = false
let cleanupFinished = false
const closeGuard = new CloseGuard()
const openRequests = new OpenRequestQueue()
const BOOTH_FILTERS = [{ name: 'thebooth 프로젝트', extensions: ['booth'] }]
let nativeCloseConfirmOpen = false

function sendProjectCommand(command: ProjectCommand): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('project:command', command)
}

/** .booth 열기 요청을 렌더러에 보낸다. 렌더러가 준비 전이면 보관했다가 project:ready 때 보낸다. */
function requestOpenProject(path: string): void {
  if (openRequests.push(path)) sendProjectCommand({ type: 'open-path', path })
}

function performClose(reason: CloseReason | null): void {
  if (reason === 'quit') app.quit()
  else if (reason === 'close' && mainWindow && !mainWindow.isDestroyed()) mainWindow.close()
}

/**
 * 닫기·종료 시도를 가드에 묻는다. true면 막았으니 호출부가 preventDefault한다.
 * 처음엔 렌더러에 close-request를 보내고, 답을 기다리는 중에 또 시도하면 네이티브 확인 창을 띄운다(closeGuard 주석 참고).
 */
function guardClose(reason: CloseReason): boolean {
  const decision = closeGuard.intercept(reason)
  if (decision.action === 'allow') return false
  if (decision.action === 'ask-renderer') sendProjectCommand({ type: 'close-request', reason: decision.reason })
  else if (decision.action === 'ask-busy') void confirmCloseWhileMigrating()
  else void confirmCloseNatively(decision.reason)
  return true
}

async function confirmCloseNatively(reason: CloseReason): Promise<void> {
  if (nativeCloseConfirmOpen || !mainWindow || mainWindow.isDestroyed()) return
  nativeCloseConfirmOpen = true
  try {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning', message: '저장하지 않은 변경이 있습니다. 저장하지 않고 닫을까요?', buttons: ['닫기', '취소'], defaultId: 1, cancelId: 1
    })
    // 창이 떠 있는 동안 종료 요청이 오면 가드가 이유를 quit로 올려 두므로 proceed가 최신 이유를 돌려준다.
    // 그사이 렌더러가 막힘이 풀려 대기를 비웠어도(cancel) "닫기"를 골랐으므로 창을 띄운 이유로 닫는다.
    if (response === 0) performClose(closeGuard.proceed(reason))
  } finally {
    nativeCloseConfirmOpen = false
  }
}

/**
 * 이전 곡을 옮기는 중 창 닫기·종료: 닫으면 남은 곡은 옮겨지지 않는다고 묻는다(기본 취소).
 * 제약: "닫기"를 고르면 앱이 끝나며 사이드카의 진행 중인 옮기기 요청이 끊긴다. 백엔드 정리 코드가 돌지 않으므로
 * 저장 위치에 임시 파일(원곡 복사용 .booth-*, .booth 쓰기용 tmp*.tmp)·원곡 사본, 드물게 .booth(쓰기는 끝났고 곡 기록
 * 저장 전에 끊긴 경우)가 남을 수 있다. 곡 기록은 마지막 저장 전이면 그대로라 이전 곡 목록에 남는다.
 */
async function confirmCloseWhileMigrating(): Promise<void> {
  if (nativeCloseConfirmOpen || !mainWindow || mainWindow.isDestroyed()) return
  nativeCloseConfirmOpen = true
  try {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning', message: '이전 곡을 옮기는 중이에요. 지금 닫으면 남은 곡은 옮겨지지 않아요.', buttons: ['닫기', '취소'], defaultId: 1, cancelId: 1
    })
    if (response === 0) performClose(closeGuard.proceed())
    else closeGuard.cancel()
  } finally {
    nativeCloseConfirmOpen = false
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/** 프로젝트 파일 기본 폴더 문서/thebooth(있는지는 따지지 않는다). 첫 실행 폴더 설정의 제안값이다. */
function projectHomeFolder(): string {
  return join(app.getPath('documents'), 'thebooth')
}

/** 내보내기 폴더 제안값 문서/thebooth/내보내기(.booth와 섞이지 않게 하위 폴더). */
function exportHomeFolder(): string {
  return join(projectHomeFolder(), '내보내기')
}

function settingsFile(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function writeLogPath(): string {
  return writeFailureLogPath(process.platform, process.env, app.getPath('home'))
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

let settingsWrite: Promise<void> = Promise.resolve()

/** 설정 읽기-합치기-쓰기를 한 줄로 세운다(동시에 바꿔도 서로 덮어쓰지 않게). */
function updateFolderSettings(patch: Partial<FolderSettings>): Promise<void> {
  const next = settingsWrite.then(async () => {
    await writeFolderSettings(settingsFile(), { ...await readFolderSettings(settingsFile()), ...patch })
  })
  settingsWrite = next.catch(() => {})
  return next
}

async function folderSettingsState(): Promise<FolderSettingsState> {
  return {
    ...await readFolderSettings(settingsFile()),
    suggested: { projectFolder: projectHomeFolder(), exportFolder: exportHomeFolder() },
    appExecutable: process.execPath,
    logPath: writeLogPath()
  }
}

/** 설정한 프로젝트 폴더. 정하지 않았으면 문서/thebooth(있는지는 따지지 않는다). */
async function projectFolder(): Promise<string> {
  return (await readFolderSettings(settingsFile())).projectFolder ?? projectHomeFolder()
}

/** 저장 대화상자 기본 폴더: 설정한 프로젝트 폴더가 있으면 거기, 아니면 문서/thebooth, 그것도 없으면 문서 폴더(만들지 않는다). */
async function defaultProjectFolder(): Promise<string> {
  const configured = (await readFolderSettings(settingsFile())).projectFolder
  if (configured && await isDirectory(configured)) return configured
  const folder = projectHomeFolder()
  return await isDirectory(folder) ? folder : app.getPath('documents')
}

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
  // 실행 환경 준비 화면(RuntimePanel)의 [다시 시도]. 실패·취소 상태에서 실행 환경을 다시 고르면(variant) 그 값으로 기록하고 구성한다
  // — 환경 설정에서 고른 값이 실패해도 여기서 바꿀 수 있어야 같은 선택만 반복하며 갇히지 않는다.
  ipcMain.handle('runtime:retry', async (event, variant?: unknown): Promise<void> => {
    assertRenderer(event)
    const choices: readonly unknown[] = runtimeVariantChoices(process.platform)
    if (variant !== undefined && !choices.includes(variant)) throw new Error('지원하지 않는 실행 환경입니다.')
    if (quitStarted || !runtime) return
    if (runtimeOperation) await runtimeOperation
    if (quitStarted) return
    // 이미 준비됐으면 지금 상태를 다시 보낸다 — 렌더러가 상태 읽기(runtime:get)에 실패해 'failed'로 멈춰 있어도 회복하게.
    if (runtime.getState().status === 'ready') {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('runtime:state', runtime.getState())
      return
    }
    if (variant !== undefined) runtime.chooseVariant(variant as RuntimeVariant)
    await startRuntime()
  })
  ipcMain.handle('runtime:cancel', async (event): Promise<void> => {
    assertRenderer(event)
    await runtime?.cancel()
  })
  ipcMain.handle('runtime:rebuild', async (event): Promise<void> => {
    assertRenderer(event)
    if (runtimeOperation) await runtimeOperation
    if (quitStarted) return
    const status = sidecar?.getState().status
    if (!runtime || runtime.getState().status !== 'ready' || !sidecar || (status !== 'failed' && status !== 'exited')) {
      throw new Error('실행 환경을 다시 구성할 수 없습니다.')
    }
    await rebuildWithSidecarStopped()
  })
  // 환경 설정의 [적용]: 고른 실행 환경으로 다시 구성한다. 처리 엔진이 살아 있어도 멈추고 진행한다
  // (진행 중인 작업이 없는지는 렌더러가 먼저 확인하고, 여기서 처리 엔진 /jobs로 한 번 더 확인한다).
  // 거부 이유(작업 진행 중·확인 실패·이미 진행 중)는 결과로 돌려주고, 잘못된 요청·준비 안 됨은 오류로 낸다.
  ipcMain.handle('runtime:reconfigure', async (event, variant: unknown): Promise<RuntimeReconfigureResult> => {
    assertRenderer(event)
    const choices: readonly unknown[] = runtimeVariantChoices(process.platform)
    if (!choices.includes(variant)) throw new Error('지원하지 않는 실행 환경입니다.')
    // 작업 확인(최대 5초) 동안 두 번째 요청이 들어와 이전 처리 엔진이 멈추기 전에 재구성을 시작하지 않도록 동기로 잠근다.
    if (reconfiguring) return { ok: false, reason: 'in-progress' }
    reconfiguring = true
    try {
      if (runtimeOperation) await runtimeOperation
      // 종료 중이면 아무것도 하지 않는다. ok: true는 '거부 안 함'(RuntimeReconfigureResult 주석) — 창이 닫히는 중이라 안내할 곳이 없다.
      if (quitStarted) return { ok: true }
      const manager = runtime
      if (!manager || manager.getState().status !== 'ready') throw new Error('실행 환경을 다시 구성할 수 없습니다.')
      const refusal = await activeJobsRefusal(sidecar?.getState())
      if (refusal) return { ok: false, reason: refusal }
      if (quitStarted) return { ok: true }
      // 선택은 처리 엔진을 멈춘 뒤에만 넘긴다 — 멈추기에 실패하면 고른 값이 다음 구성에 남지 않는다.
      await rebuildWithSidecarStopped(() => manager.chooseVariant(variant as RuntimeVariant))
      return { ok: true }
    } finally {
      reconfiguring = false
    }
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
  ipcMain.handle('shell:open-external', async (event, value: unknown): Promise<void> => {
    assertRenderer(event)
    const url = externalUrl(value)
    if (!url) throw new Error('https 주소만 열 수 있습니다.')
    await shell.openExternal(url)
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
  ipcMain.handle('project:open-dialog', async (event): Promise<string | null> => {
    assertRenderer(event)
    const result = await dialog.showOpenDialog(mainWindow!, { title: '프로젝트 열기', filters: BOOTH_FILTERS, properties: ['openFile'] })
    const path = result.canceled ? null : (result.filePaths[0] ?? null)
    // 필터를 우회해 고른 파일(모든 파일 보기 등)은 렌더러에 넘기지 않는다.
    if (path !== null && !isBoothPath(path)) throw new Error(NOT_BOOTH_FILE_MESSAGE)
    return path
  })
  ipcMain.handle('project:save-dialog', async (event, options: unknown): Promise<string | null> => {
    assertRenderer(event)
    if (!isSaveProjectOptions(options)) throw new Error('저장 옵션이 올바르지 않습니다.')
    const defaultPath = join(await defaultProjectFolder(), ensureBoothExtension(sanitizeFileName(options.defaultName)))
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: '프로젝트 저장', defaultPath, filters: BOOTH_FILTERS, properties: ['createDirectory', 'showOverwriteConfirmation']
    })
    if (result.canceled || !result.filePath) return null
    const path = ensureBoothExtension(result.filePath)
    if (needsOverwriteConfirm(result.filePath, path, await pathExists(path))) {
      const { response } = await dialog.showMessageBox(mainWindow!, {
        type: 'warning', message: `${basename(path)}이(가) 이미 있습니다. 바꿀까요?`, buttons: ['바꾸기', '취소'], defaultId: 1, cancelId: 1
      })
      if (response !== 0) return null
    }
    return path
  })
  ipcMain.handle('project:default-folder', async (event): Promise<string> => {
    assertRenderer(event)
    return projectFolder()
  })
  ipcMain.handle('folders:get', async (event): Promise<FolderSettingsState> => {
    assertRenderer(event)
    return folderSettingsState()
  })
  ipcMain.handle('folders:set', async (event, patch: unknown): Promise<FolderSettingsState> => {
    assertRenderer(event)
    if (!isFolderSettingsPatch(patch)) throw new Error('폴더 설정이 올바르지 않습니다.')
    for (const path of Object.values(patch)) {
      if (!path || !await isDirectory(path)) throw new Error('폴더가 없습니다.')
    }
    await updateFolderSettings(patch)
    return folderSettingsState()
  })
  // 폴더를 고를 때마다 렌더러가 부른다(사이드카 /fs/probe와 함께). 폴더 만들기는 제안한 기본 폴더에만 한다
  // (렌더러가 넘긴 임의 경로에 폴더를 만들지 않게).
  ipcMain.handle('folder:probe', async (event, path: unknown, options: unknown): Promise<FolderCheck> => {
    assertRenderer(event)
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('폴더 절대 경로가 필요합니다.')
    const wantsCreate = typeof options === 'object' && options !== null && 'create' in options && options.create === true
    const create = wantsCreate && [projectHomeFolder(), exportHomeFolder()].some((folder) => resolve(folder) === resolve(path))
    return probeFolder(path, process.platform, { create, onFailure: (error) => void logWriteFailure(writeLogPath(), 'probe', path, error) })
  })
  // 이전 곡 옮기기 직전: 기본 폴더(문서/thebooth)만 없으면 만든다. 사용자가 고른 폴더는 대화상자로 고른 이미 있는 폴더라
  // 만들지 않고 폴더인지 확인만 한다(렌더러가 넘긴 임의 경로에 폴더를 만들지 않게).
  // 실패(폴더 없음·만들기 막힘)는 예외 대신 분류한 결과로 돌려준다. IPC 오류는 문자열만 건너가 렌더러가 코드를 알 수 없어서.
  ipcMain.handle('project:prepare-folder', async (event, path: unknown): Promise<PrepareFolderResult> => {
    assertRenderer(event)
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('폴더 절대 경로가 필요합니다.')
    if (resolve(path) === resolve(projectHomeFolder())) {
      try {
        await mkdir(path, { recursive: true })
      } catch (error) {
        void logWriteFailure(writeLogPath(), 'migrate-prepare', path, error)
        return classifyCreateFailure(error, path, process.platform)
      }
    }
    if (!await isDirectory(path)) return { ok: false, kind: 'missing', message: FOLDER_MISSING }
    return { ok: true, path }
  })
  // 이전 곡을 옮기는 중인지. 그동안 창 닫기·앱 종료를 가로챈다(closeGuard busy). 창 제목에는 영향이 없다.
  ipcMain.handle('app:migrating', (event, running: unknown): void => {
    assertRenderer(event)
    if (typeof running !== 'boolean') throw new Error('옮기기 상태가 올바르지 않습니다.')
    closeGuard.setBusy(running)
  })
  ipcMain.handle('project:window', (event, state: unknown): void => {
    assertRenderer(event)
    if (state !== null && !isProjectWindowState(state)) throw new Error('프로젝트 창 상태가 올바르지 않습니다.')
    closeGuard.setDirty(closeGuardDirty(state))
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.setTitle(windowTitle(state))
    if (process.platform === 'darwin') {
      mainWindow.setDocumentEdited(state?.dirty ?? false)
      mainWindow.setRepresentedFilename(state?.path ?? '')
    }
  })
  ipcMain.handle('project:add-recent', (event, path: unknown): void => {
    assertRenderer(event)
    if (typeof path !== 'string' || !isAbsolute(path) || !isBoothPath(path)) throw new Error('.booth 절대 경로가 필요합니다.')
    app.addRecentDocument(path)
  })
  // 창 닫기 버튼과 같은 'close' 이벤트를 거치므로 저장 안 된 변경 가드가 그대로 적용된다.
  ipcMain.handle('window:close', (event): void => {
    assertRenderer(event)
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close()
  })
  ipcMain.handle('project:close-proceed', (event): void => {
    assertRenderer(event)
    performClose(closeGuard.proceed())
  })
  ipcMain.handle('project:close-cancel', (event): void => {
    assertRenderer(event)
    closeGuard.cancel()
  })
  ipcMain.handle('project:ready', (event): void => {
    assertRenderer(event)
    for (const path of openRequests.ready()) sendProjectCommand({ type: 'open-path', path })
  })
}

function sidecarStateChanged(state: SidecarState): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('sidecar:state', state)
}

/**
 * 처리 엔진을 멈춘 뒤 실행 환경을 강제로 다시 구성하고 처리 엔진을 새로 띄운다(runtime:rebuild·runtime:reconfigure 공통).
 * 멈추기에 실패하면 이전 처리 엔진을 되돌려 놓고 오류를 낸다. 처리 엔진이 없으면 바로 구성한다.
 * beforeStart는 멈추기에 성공한 뒤 구성 직전에만 부른다(실행 환경 선택 등).
 */
async function rebuildWithSidecarStopped(beforeStart?: () => void): Promise<void> {
  const previous = sidecar
  sidecar = undefined
  sidecarStateChanged({ status: 'starting' })
  if (previous) {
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
  }
  if (quitStarted) return
  beforeStart?.()
  await startRuntime(true)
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
  // 창 제목은 메인이 프로젝트 상태로 정한다(index.html의 <title>이 덮어쓰지 않게).
  mainWindow.on('page-title-updated', (event) => event.preventDefault())
  // 저장 안 된 변경이 있으면 바로 닫지 않고 확인을 받는다. 종료 정리 중에는 막지 않는다.
  mainWindow.on('close', (event) => {
    if (!quitStarted && guardClose('close')) event.preventDefault()
  })
  // 화면이 다시 읽히거나 죽으면 렌더러 상태(편집 내용·확인 창)가 사라졌으므로 준비 신호를 다시 기다리고 가로채기 상태를 비운다.
  const rendererReset = () => {
    openRequests.reset()
    closeGuard.reset()
  }
  mainWindow.webContents.on('did-start-loading', rendererReset)
  mainWindow.webContents.on('render-process-gone', rendererReset)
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
app.on('second-instance', (_event, argv: string[], workingDirectory: string) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
  for (const path of boothPathsFromArgv(argv.slice(1), workingDirectory)) requestOpenProject(path)
})
// macOS Finder·Dock에서 .booth를 열면 오는 이벤트. 준비 전에도 올 수 있어 최상단에서 등록한다.
app.on('open-file', (event, path: string) => {
  event.preventDefault()
  if (isBoothPath(path)) requestOpenProject(path)
})
if (hasInstanceLock) {
  for (const path of boothPathsFromArgv(process.argv.slice(1), process.cwd())) requestOpenProject(path)
}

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
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(process.platform, app.isPackaged, (type) => sendProjectCommand({ type }))))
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
  // 저장 안 된 변경이 있으면 종료 정리를 시작하지 않고 확인을 받는다. 진행하면 app.quit()으로 다시 들어온다.
  if (guardClose('quit')) return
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
