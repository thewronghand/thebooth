import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'

app.setPath('userData', join(process.env.UI_TEST_TMP, 'electron'))
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
void app.whenReady().then(async () => {
  if (process.platform === 'darwin') app.dock.hide()
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, backgroundThrottling: false } })
  window.webContents.on('console-message', (event) => console.error(event.message))
  await window.loadURL(process.argv[2])
  console.log(JSON.stringify(await window.webContents.executeJavaScript('window.measurePractice()')))
  app.exit(0)
}).catch((error) => { console.error(error); app.exit(1) })
