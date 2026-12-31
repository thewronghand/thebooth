import { app, Menu, protocol } from 'electron'
import { reportFailure } from '@shared/reportFailure'
import { clearRecordings, createAppContext, stopPhoneTransfers } from './appContext'
import { appMenuTemplate } from './appMenu'
import { createUpdater } from './createUpdater'
import { createWindow } from './createWindow'
import { electronDataPath } from './dataPaths'
import { registerIpc } from './ipc'
import { boothPathsFromArgv, isBoothPath } from './projectFile'
import { limitPermissions, serveRendererFiles } from './rendererAccess'

app.setName('thebooth')
app.setPath('userData', electronDataPath(process.platform, process.env, app.getPath('home')))
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])

const context = createAppContext()
const { window, closing, engine, errors, hasInstanceLock } = context
let cleanupFinished = false

function requestOpenProject(path: string): void {
  if (context.openRequests.push(path)) window.sendProjectCommand({ type: 'open-path', path })
}

if (!hasInstanceLock) app.quit()
app.on('second-instance', (_event, argv: string[], workingDirectory: string) => {
  window.bringToFront()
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
  serveRendererFiles()
  limitPermissions(window)
  registerIpc(context)
  const updates = createUpdater(context)
  context.updater = updates
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(process.platform, app.isPackaged, (type) => window.sendProjectCommand({ type }), () => void context.errorDialogs.openFeedback(false), updates && (() => void updates.check(true)))))
  await createWindow(context)
  void updates?.check(false)
  void context.usage.countLaunch()
}).catch((error: unknown) => {
  reportFailure('[app] 창을 열지 못했습니다.', error)
  app.quit()
})

app.on('window-all-closed', () => { stopPhoneTransfers(context); app.quit() })
app.on('before-quit', (event) => {
  if (cleanupFinished) return
  event.preventDefault()
  if (closing.quitStarted) return
  if (closing.intercept('quit')) return
  closing.quitStarted = true
  stopPhoneTransfers(context)
  context.updater?.stop()
  void engine.stopAll().then((results) => {
    for (const result of results) {
      if (result.status === 'rejected') reportFailure('[app] 프로세스 종료 실패', result.reason)
    }
  }).then(() => clearRecordings(context)).then(() => errors.flush()).finally(() => {
    cleanupFinished = true
    context.updater?.launchPending()
    app.quit()
  })
})
