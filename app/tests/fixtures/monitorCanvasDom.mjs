import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'
app.setPath('userData', join(process.env.UI_TEST_TMP, 'electron'))
app.setPath('sessionData', join(process.env.UI_TEST_TMP, 'session'))
app.disableHardwareAcceleration()
void app.whenReady().then(async () => {
  if (process.platform === 'darwin') app.dock.hide()
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  window.webContents.on('console-message', (_event, _level, message) => console.error(message))
  await window.loadURL(process.argv[2])
  const result = await window.webContents.executeJavaScript('window.runCanvasLifecycle()')
  console.log(JSON.stringify(result))
  window.destroy(); app.exit(0)
}).catch((error) => { console.error(error); app.exit(1) })
