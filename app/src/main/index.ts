import { access, lstat, mkdir, realpath, stat } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, net, protocol, screen, session, shell, systemPreferences, type IpcMainInvokeEvent } from 'electron'
import { isFittedLayout, NOT_BOOTH_FILE_MESSAGE, runtimeVariantChoices, type CloseReason, type FolderCheck, type FolderSettingsState, type ProjectCommand, type RuntimeReconfigureResult, type RuntimeState, type RuntimeVariant, type SidecarState, type UpdateState } from '@shared/ipc'
import { isAppIconTheme } from '@shared/dotIcon'
import { isWindowColors } from '@shared/titleBar'
import { cleanReport, errorReport, type ErrorSharing } from '@shared/errorReport'
import { reportFailure, sendFailuresTo } from '@shared/reportFailure'
import { isRecordingId } from '@shared/recording'
import { FOLDER_MISSING, type FolderSettings, type PrepareFolderResult } from '@shared/writeAccess'
import { AppIcon } from './appIcon'
import { appMenuTemplate } from './appMenu'
import { isFolderSettingsPatch, readFolderSettings, writeFolderSettings } from './appSettings'
import { CloseGuard } from './closeGuard'
import { alignmentLogPath, cacheRoot, dataRoot, deletedSongPath, electronDataPath, errorLogPath, platformdirsEnv, writeFailureLogPath } from './dataPaths'
import { engineStateReport } from './engineErrors'
import { ErrorReporter } from './errorReporter'
import { externalUrl } from './externalUrl'
import { feedbackUrl } from '@shared/feedbackForm'
import { isOpenFileOptions } from './fileOptions'
import { boothPathsFromArgv, closeGuardDirty, ensureBoothExtension, isBoothPath, isProjectWindowState, isSaveProjectOptions, needsOverwriteConfirm, OpenRequestQueue, sanitizeFileName, windowTitle } from './projectFile'
import { PhoneAppShare } from './phoneAppShare'
import { isPracticeFilePath, PhoneSender } from './phoneSender'
import { physicalPrivateAddresses, privateAddresses } from './privateAddresses'
import { watchProcess } from './processErrors'
import { isRecordingPart, RecordingStore } from './recordings'
import { songBackground } from './songBackground'
import { isWithinRendererRoot, PACKAGED_RENDERER_URL, rendererFilePath } from './rendererProtocol'
import { RuntimeManager } from './runtime'
import { packagedSidecarLaunch } from './runtimeConfig'
import { createSentrySender, SENTRY_DSN } from './sentry'
import { SidecarManager } from './sidecar'
import { activeJobsRefusal } from './sidecarJobs'
import { allowsPermission, sameOrigin } from './permissions'
import { createSplash } from './splash'
import { systemName, systemVersion } from './systemInfo'
import { MacInstaller, WindowsInstaller } from './updateInstaller'
import { openAppMenu, paintWindow, reportWindow, showTitle, TITLE_BAR_OPTIONS } from './titleBar'
import { Updater } from './updater'
import { updateAssetName } from './updateRelease'
import { isWindowLayout, LAYOUT_SPECS, WindowLayoutController } from './windowLayout'
import { classifyCreateFailure, logWriteFailure, probeFolder } from './writeProbe'

app.setName('thebooth')
app.setPath('userData', electronDataPath(process.platform, process.env, app.getPath('home')))
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])

let mainWindow: BrowserWindow | undefined
let splashWindow: BrowserWindow | undefined
let windowLayout: WindowLayoutController | undefined
let sidecar: SidecarManager | undefined
let stoppingSidecar: Promise<void> | undefined
let runtime: RuntimeManager | undefined
let runtimeOperation: Promise<void> | undefined
let reconfiguring = false
let rendererUrl: string | undefined
let updater: Updater | undefined
let quitStarted = false
let cleanupFinished = false
let mainErrorShown = false
const sentryDsn = process.env.THEBOOTH_SENTRY_DSN ?? (app.isPackaged ? SENTRY_DSN : '')
const errors = new ErrorReporter({
  logPath: errorLogPath(process.platform, process.env, app.getPath('home')),
  settingsPath: join(app.getPath('userData'), 'error-sharing.json'),
  system: () => [`thebooth ${app.getVersion()}`, `${systemName(process.platform)} ${systemVersion()}`, process.arch, runtimeVariant()].filter(Boolean).join(' · '),
  send: sentryDsn ? createSentrySender({
    dsn: sentryDsn, version: app.getVersion(), platform: process.platform, osVersion: systemVersion(), arch: process.arch,
    variant: runtimeVariant, fetch: (url, init) => net.fetch(url, init)
  }) : null,
  onSharing: (state) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('errors:sharing', state) }
})
sendFailuresTo((label, error) => errors.record(errorReport('main', 'warning', error, label)))
watchProcess((report) => errors.record(report), () => { void showMainError() })
const appIcon = new AppIcon({
  platform: process.platform,
  packaged: app.isPackaged,
  images: nativeImage,
  dock: () => app.dock,
  window: () => mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined
})
const phoneSender = new PhoneSender({
  addresses: () => privateAddresses(networkInterfaces()),
  onState: (state) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('phone-send:state', state) }
})
const phoneAppShare = new PhoneAppShare({
  version: app.getVersion(),
  folder: join(cacheRoot(process.platform, process.env, app.getPath('home')), 'phone-app'),
  fetch: (url, init) => net.fetch(url, init),
  addresses: () => physicalPrivateAddresses(networkInterfaces()),
  onState: (state) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('phone-app:state', state) }
})
const closeGuard = new CloseGuard()
const openRequests = new OpenRequestQueue()
const BOOTH_FILTERS = [{ name: 'thebooth 프로젝트', extensions: ['booth'] }]
let nativeCloseConfirmOpen = false
const recordings = new RecordingStore(cacheRoot(process.platform, process.env, app.getPath('home')))

async function clearRecordings(): Promise<void> {
  if (hasInstanceLock) await recordings.clear().catch((error: unknown) => reportFailure('[recording] 임시 녹음을 지우지 못했습니다.', error))
}

function runtimeVariant(): string | null {
  const state = runtime?.getState()
  return state && 'variant' in state ? state.variant ?? null : null
}

async function copyErrorInfo(): Promise<void> {
  clipboard.writeText(await errors.copyText())
}

async function openFeedback(withErrors: boolean): Promise<void> {
  const os = [`${systemName(process.platform)} ${systemVersion()}`, process.arch, runtimeVariant()].filter(Boolean).join(' · ')
  try {
    await shell.openExternal(feedbackUrl({ version: app.getVersion(), os, errors: withErrors ? await errors.newestFirst() : [] }))
  } catch (error) {
    reportFailure('[feedback] 의견 보내기 폼을 열지 못했습니다.', error)
    await dialog.showMessageBox({ type: 'error', message: '브라우저를 열지 못했습니다.', detail: '기본 브라우저를 확인한 뒤 다시 시도해 주세요.', buttons: ['확인'] })
  }
}

async function showMainError(): Promise<void> {
  if (mainErrorShown || quitStarted) return
  mainErrorShown = true
  if (!app.isReady()) {
    dialog.showErrorBox('thebooth를 시작하지 못했습니다.', '앱을 다시 켜 주세요.')
    await errors.flush()
    app.exit(1)
    return
  }
  const { response } = await dialog.showMessageBox({
    type: 'error', message: '예상하지 못한 문제가 생겼습니다.', detail: '앱이 이상하게 움직이면 저장한 뒤 다시 켜 주세요.', buttons: ['확인', '오류 정보 복사'], defaultId: 0, cancelId: 0
  })
  if (response === 1) await copyErrorInfo()
}

async function offerReload(win: BrowserWindow): Promise<void> {
  for (;;) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'error', message: '화면이 멈췄습니다. 다시 열까요?', detail: '저장하지 않은 변경은 사라질 수 있습니다.', buttons: ['다시 열기', '오류 정보 복사', '종료'], defaultId: 0, cancelId: 0
    })
    if (win.isDestroyed()) return
    if (response === 0) { win.webContents.reload(); return }
    if (response === 2) { app.quit(); return }
    await copyErrorInfo()
  }
}

function rendererReset(): void {
  openRequests.reset()
  closeGuard.reset()
  updater?.cancelInstall()
  phoneSender.stop()
  phoneAppShare.stop()
  void clearRecordings()
}

function sendProjectCommand(command: ProjectCommand): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('project:command', command)
}

function requestOpenProject(path: string): void {
  if (openRequests.push(path)) sendProjectCommand({ type: 'open-path', path })
}

function cancelPendingClose(): void {
  closeGuard.cancel()
  updater?.cancelInstall()
}

function performClose(reason: CloseReason | null): void {
  if (reason === 'quit') app.quit()
  else if (reason === 'close' && mainWindow && !mainWindow.isDestroyed()) mainWindow.close()
}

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
    if (response === 0) performClose(closeGuard.proceed(reason))
  } finally {
    nativeCloseConfirmOpen = false
  }
}

async function confirmCloseWhileMigrating(): Promise<void> {
  if (nativeCloseConfirmOpen || !mainWindow || mainWindow.isDestroyed()) return
  nativeCloseConfirmOpen = true
  try {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning', message: '이전 곡을 옮기는 중이에요. 지금 닫으면 남은 곡은 옮겨지지 않아요.', buttons: ['닫기', '취소'], defaultId: 1, cancelId: 1
    })
    if (response === 0) performClose(closeGuard.proceed())
    else cancelPendingClose()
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

function projectHomeFolder(): string {
  return join(app.getPath('documents'), 'thebooth')
}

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

async function projectFolder(): Promise<string> {
  return (await readFolderSettings(settingsFile())).projectFolder ?? projectHomeFolder()
}

async function defaultProjectFolder(): Promise<string> {
  const configured = (await readFolderSettings(settingsFile())).projectFolder
  if (configured && await isDirectory(configured)) return configured
  const folder = projectHomeFolder()
  return await isDirectory(folder) ? folder : app.getPath('documents')
}

function assertRenderer(event: IpcMainInvokeEvent): void {
  const frame = event.senderFrame
  if (!mainWindow || !rendererUrl || !frame || event.sender !== mainWindow.webContents || frame !== mainWindow.webContents.mainFrame || !sameOrigin(frame.url, rendererUrl)) {
    throw new Error('허용되지 않은 화면의 요청입니다.')
  }
}

function registerIpc(): void {
  ipcMain.handle('runtime:get', (event): RuntimeState => {
    assertRenderer(event)
    return runtime?.getState() ?? { status: 'ready', variant: 'development' }
  })
  ipcMain.handle('runtime:retry', async (event, variant?: unknown): Promise<void> => {
    assertRenderer(event)
    const choices: readonly unknown[] = runtimeVariantChoices(process.platform)
    if (variant !== undefined && !choices.includes(variant)) throw new Error('지원하지 않는 실행 환경입니다.')
    if (quitStarted || !runtime) return
    if (runtimeOperation) await runtimeOperation
    if (quitStarted) return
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
  ipcMain.handle('runtime:reconfigure', async (event, variant: unknown): Promise<RuntimeReconfigureResult> => {
    assertRenderer(event)
    const choices: readonly unknown[] = runtimeVariantChoices(process.platform)
    if (!choices.includes(variant)) throw new Error('지원하지 않는 실행 환경입니다.')
    if (reconfiguring) return { ok: false, reason: 'in-progress' }
    reconfiguring = true
    try {
      if (runtimeOperation) await runtimeOperation
      if (quitStarted) return { ok: true }
      const manager = runtime
      if (!manager || manager.getState().status !== 'ready') throw new Error('실행 환경을 다시 구성할 수 없습니다.')
      const refusal = await activeJobsRefusal(sidecar?.getState())
      if (refusal) return { ok: false, reason: refusal }
      if (quitStarted) return { ok: true }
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
  ipcMain.handle('update:get', (event): UpdateState => {
    assertRenderer(event)
    return updater?.getState() ?? { status: 'idle' }
  })
  ipcMain.handle('update:check', async (event): Promise<void> => {
    assertRenderer(event)
    await updater?.check(true)
  })
  ipcMain.handle('update:download', async (event): Promise<void> => {
    assertRenderer(event)
    await updater?.download()
  })
  ipcMain.handle('update:install', async (event): Promise<void> => {
    assertRenderer(event)
    await updater?.install()
  })
  ipcMain.handle('update:dismiss', (event): void => {
    assertRenderer(event)
    updater?.dismiss()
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
  ipcMain.handle('phone-send:start', async (event, path: unknown): Promise<void> => {
    assertRenderer(event)
    if (!isPracticeFilePath(path)) throw new Error('폰용 연습 파일 절대 경로가 필요합니다.')
    if (!quitStarted) await phoneSender.start(path)
  })
  ipcMain.handle('phone-send:stop', (event): void => {
    assertRenderer(event)
    phoneSender.stop()
  })
  ipcMain.handle('phone-app:start', async (event): Promise<void> => {
    assertRenderer(event)
    if (!quitStarted) await phoneAppShare.start()
  })
  ipcMain.handle('phone-app:stop', (event): void => {
    assertRenderer(event)
    phoneAppShare.stop()
  })
  ipcMain.handle('recording:start', async (event): Promise<string> => {
    assertRenderer(event)
    return recordings.create()
  })
  ipcMain.handle('recording:append', async (event, id: unknown, part: unknown): Promise<void> => {
    assertRenderer(event)
    if (!isRecordingId(id) || !isRecordingPart(part)) throw new Error('녹음 조각이 올바르지 않습니다.')
    await recordings.append(id, part)
  })
  ipcMain.handle('recording:discard', async (event, id: unknown): Promise<void> => {
    assertRenderer(event)
    if (!isRecordingId(id)) throw new Error('녹음 이름이 올바르지 않습니다.')
    await recordings.discard(id)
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
  ipcMain.handle('errors:report', (event, value: unknown): void => {
    assertRenderer(event)
    const report = cleanReport(value)
    if (!report || report.source !== 'renderer') throw new Error('오류 보고 형식이 올바르지 않습니다.')
    errors.record(report)
  })
  ipcMain.handle('errors:copy', async (event): Promise<void> => {
    assertRenderer(event)
    await copyErrorInfo()
  })
  ipcMain.handle('feedback:open', async (event, withErrors: unknown): Promise<void> => {
    assertRenderer(event)
    await openFeedback(withErrors === true)
  })
  ipcMain.handle('errors:get-sharing', async (event): Promise<ErrorSharing> => {
    assertRenderer(event)
    return errors.sharing()
  })
  ipcMain.handle('errors:set-sharing', async (event, on: unknown): Promise<ErrorSharing> => {
    assertRenderer(event)
    if (typeof on !== 'boolean') throw new Error('오류 정보 보내기 설정이 올바르지 않습니다.')
    return errors.setConsent(on)
  })
  ipcMain.handle('window:screen-lost', (event): void => {
    assertRenderer(event)
    rendererReset()
  })
  ipcMain.handle('window:reload', (event): void => {
    assertRenderer(event)
    mainWindow?.webContents.reload()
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
    // 외부 제약: 운영체제 열기 대화상자는 필터 밖 파일(모든 파일 보기)도 고를 수 있다.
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
  ipcMain.handle('folder:probe', async (event, path: unknown, options: unknown): Promise<FolderCheck> => {
    assertRenderer(event)
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('폴더 절대 경로가 필요합니다.')
    const wantsCreate = typeof options === 'object' && options !== null && 'create' in options && options.create === true
    const create = wantsCreate && [projectHomeFolder(), exportHomeFolder()].some((folder) => resolve(folder) === resolve(path))
    return probeFolder(path, process.platform, { create, onFailure: (error) => void logWriteFailure(writeLogPath(), 'probe', path, error) })
  })
  // 외부 제약: ipcMain.handle에서 던진 오류는 메시지 문자열만 렌더러로 건너간다.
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
    showTitle(mainWindow, windowTitle(state))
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
    cancelPendingClose()
  })
  ipcMain.handle('app:icon', (event, theme: unknown): void => {
    assertRenderer(event)
    if (!isAppIconTheme(theme)) throw new Error('앱 아이콘 테마가 올바르지 않습니다.')
    appIcon.choose(theme)
  })
  ipcMain.handle('window:colors', (event, colors: unknown): void => {
    assertRenderer(event)
    if (!isWindowColors(colors)) throw new Error('창 색이 올바르지 않습니다.')
    if (mainWindow && !mainWindow.isDestroyed()) paintWindow(mainWindow, process.platform, colors)
  })
  ipcMain.handle('window:menu', (event): void => {
    assertRenderer(event)
    if (mainWindow && !mainWindow.isDestroyed()) openAppMenu(Menu.getApplicationMenu(), mainWindow)
  })
  ipcMain.handle('window:layout', (event, layout: unknown): void => {
    assertRenderer(event)
    if (!isWindowLayout(layout)) throw new Error('창 배치가 올바르지 않습니다.')
    windowLayout?.apply(layout)
  })
  ipcMain.handle('window:fit', (event, layout: unknown, contentHeight: unknown): void => {
    assertRenderer(event)
    if (!isFittedLayout(layout) || typeof contentHeight !== 'number' || !Number.isFinite(contentHeight) || contentHeight <= 0) throw new Error('창 높이 요청이 올바르지 않습니다.')
    windowLayout?.fit(layout, contentHeight * event.sender.getZoomFactor())
  })
  ipcMain.handle('project:ready', (event): void => {
    assertRenderer(event)
    for (const path of openRequests.ready()) sendProjectCommand({ type: 'open-path', path })
  })
}

let engineFailureRecorded = false

function sidecarStateChanged(state: SidecarState): void {
  const failure = engineStateReport(state)
  if (failure && !engineFailureRecorded) errors.record(failure)
  engineFailureRecorded = failure !== null
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('sidecar:state', state)
}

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
      startupTimeoutMs: 120_000, onState: (state) => { if (sidecar === engine) sidecarStateChanged(state) },
      onError: (report) => errors.record(report)
    })
    sidecar = engine
    await engine.restart()
  })().finally(() => { if (runtimeOperation === operation) runtimeOperation = undefined })
  runtimeOperation = operation
  return operation
}

async function createWindow(): Promise<void> {
  rendererUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
  const devIcon = app.isPackaged ? undefined : join(app.getAppPath(), 'build/icon.png')
  if (devIcon && process.platform === 'darwin') app.dock?.setIcon(devIcon)
  const workArea = screen.getPrimaryDisplay().workArea
  const splash = createSplash(app.getVersion(), workArea)
  splashWindow = splash
  splash.on('closed', () => {
    if (splashWindow === splash) splashWindow = undefined
    if (!quitStarted && mainWindow && !mainWindow.isDestroyed()) windowLayout?.reveal()
  })
  const initial = LAYOUT_SPECS.setup
  mainWindow = new BrowserWindow({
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
  const win = mainWindow
  reportWindow(win)
  windowLayout = new WindowLayoutController(win, (bounds) => screen.getDisplayMatching(bounds).workArea, closeSplash)
  const revealWindow = () => { if (!win.isDestroyed()) windowLayout?.reveal() }
  win.webContents.on('did-fail-load', revealWindow)
  win.webContents.on('render-process-gone', (_event, details) => {
    revealWindow()
    if (details.reason === 'clean-exit' || quitStarted || win.isDestroyed()) return
    errors.record({ source: 'renderer', level: 'error', kind: 'RendererGone', code: details.reason, note: null, frames: [] })
    void offerReload(win)
  })
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault())
  // 외부 제약: Electron은 창 제목을 문서 <title>로 바꾼다.
  mainWindow.on('page-title-updated', (event) => event.preventDefault())
  mainWindow.on('close', (event) => {
    if (!quitStarted && guardClose('close')) event.preventDefault()
  })
  mainWindow.webContents.on('did-start-loading', rendererReset)
  mainWindow.webContents.on('render-process-gone', rendererReset)
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  if (rendererUrl) {
    const engine = new SidecarManager({
      launch: { command: 'uv', args: ['run', 'thebooth', 'serve', '--port', '0'], cwd: resolve(app.getAppPath(), '..'), env: platformdirsEnv(process.platform, dataRoot(process.platform, process.env, app.getPath('home'))) },
      rendererUrl,
      onState: (state) => { if (sidecar === engine) sidecarStateChanged(state) },
      onError: (report) => errors.record(report)
    })
    sidecar = engine
    void engine.restart().catch((error: unknown) => reportFailure('[sidecar] 시작 실패', error))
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
        if (state.status === 'failed') errors.record({ source: 'setup', level: 'error', kind: 'RuntimeSetupFailed', code: null, note: state.message, frames: [] })
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('runtime:state', state)
      }
    })
    void startRuntime().catch((error: unknown) => reportFailure('[runtime] 시작 실패', error))
    await mainWindow.loadURL(rendererUrl)
  }
}

function createUpdater(): Updater | undefined {
  const version = app.getVersion()
  if (!app.isPackaged || !updateAssetName(version, process.platform, process.arch)) return undefined
  const folder = join(cacheRoot(process.platform, process.env, app.getPath('home')), 'updates')
  return new Updater({
    platform: process.platform, arch: process.arch, version, folder,
    installer: process.platform === 'darwin' ? new MacInstaller(process.execPath, folder) : new WindowsInstaller(),
    fetch: (url, init) => net.fetch(url, init),
    refusal: () => activeJobsRefusal(sidecar?.getState()),
    quit: () => app.quit(),
    onState: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:state', state)
    }
  })
}

function closeSplash(): void {
  if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close()
  splashWindow = undefined
}

const hasInstanceLock = app.requestSingleInstanceLock()
if (!hasInstanceLock) app.quit()
app.on('second-instance', (_event, argv: string[], workingDirectory: string) => {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  } else if (splashWindow && !splashWindow.isDestroyed()) splashWindow.focus()
  else if (mainWindow && !mainWindow.isDestroyed()) windowLayout?.reveal()
  for (const path of boothPathsFromArgv(argv.slice(1), workingDirectory)) requestOpenProject(path)
})
// 외부 제약: macOS open-file은 app ready 전에도 온다.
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
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const allowed = allowsPermission(permission, details.requestingUrl, rendererUrl, 'mediaTypes' in details ? details.mediaTypes : undefined)
    if (!allowed || permission !== 'media' || process.platform !== 'darwin') { callback(allowed); return }
    void systemPreferences.askForMediaAccess('microphone').then(callback, () => callback(false))
  })
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) => allowsPermission(permission, requestingOrigin, rendererUrl, [details.mediaType]))
  registerIpc()
  const updates = createUpdater()
  updater = updates
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(process.platform, app.isPackaged, (type) => sendProjectCommand({ type }), () => void openFeedback(false), updates && (() => void updates.check(true)))))
  await createWindow()
  void updates?.check(false)
}).catch((error: unknown) => {
  reportFailure('[app] 창을 열지 못했습니다.', error)
  app.quit()
})

app.on('window-all-closed', () => { phoneSender.stop(); phoneAppShare.stop(); app.quit() })
app.on('before-quit', (event) => {
  if (cleanupFinished) return
  event.preventDefault()
  if (quitStarted) return
  if (guardClose('quit')) return
  quitStarted = true
  phoneSender.stop()
  phoneAppShare.stop()
  updater?.stop()
  void Promise.allSettled([runtime?.cancel(), sidecar?.stop(), stoppingSidecar]).then((results) => {
    for (const result of results) {
      if (result.status === 'rejected') reportFailure('[app] 프로세스 종료 실패', result.reason)
    }
  }).then(clearRecordings).then(() => errors.flush()).finally(() => {
    cleanupFinished = true
    updater?.launchPending()
    app.quit()
  })
})
