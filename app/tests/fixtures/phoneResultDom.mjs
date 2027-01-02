import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'

const SIZES = [[568, 320], [640, 360], [740, 360], [640, 260]]

app.setPath('userData', join(process.env.UI_TEST_TMP, 'electron'))
app.setPath('sessionData', join(process.env.UI_TEST_TMP, 'electron-session'))
app.disableHardwareAcceleration()

void app.whenReady().then(async () => {
  if (process.platform === 'darwin') app.dock.hide()
  const window = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { sandbox: true, backgroundThrottling: false } })
  window.webContents.on('console-message', (_event, _level, message) => console.error(message))
  window.webContents.debugger.attach('1.3')
  const output = {}
  for (const query of ['', '?refused']) for (const [width, height] of SIZES) {
    await window.loadURL(process.argv[2] + query)
    await window.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true })
    output[`${width}x${height}${query}`] = await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      let attempts = 0
      const check = () => {
        if (window.measureThemes && innerWidth === ${width} && document.querySelector('[aria-label="녹음 조작"]')) window.measureThemes().then(resolve, reject)
        else if (++attempts > 1000) reject(new Error('화면을 기다리는 시간이 초과되었습니다.'))
        else setTimeout(check, 20)
      }
      check()
    })`)
  }
  console.log(JSON.stringify(output))
  window.destroy()
  app.exit(0)
}).catch((error) => {
  console.error(error)
  app.exit(1)
})
