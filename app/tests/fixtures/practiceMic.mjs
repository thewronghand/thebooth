import { app, BrowserWindow, session } from 'electron'
import { join } from 'node:path'

app.setPath('userData', join(process.env.UI_TEST_TMP, process.argv[3]))
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
void app.whenReady().then(async () => {
  if (process.platform === 'darwin') app.dock.hide()
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  const window = new BrowserWindow({ show: false, width: 1200, height: 800, useContentSize: true, webPreferences: { sandbox: true, backgroundThrottling: false } })
  window.webContents.setAudioMuted(true)
  window.webContents.on('console-message', (event) => console.error(event.message))
  await window.loadURL(process.argv[2])
  const measured = await window.webContents.executeJavaScript(`window.${process.argv[3]}()`)
  process.stdout.write(`${JSON.stringify(measured)}\n`, () => app.exit(0))
}).catch((error) => { console.error(error); app.exit(1) })
