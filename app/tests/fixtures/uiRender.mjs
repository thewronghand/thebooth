import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'

app.setPath('userData', join(process.env.UI_TEST_TMP, 'electron'))
app.setPath('sessionData', join(process.env.UI_TEST_TMP, 'electron-session'))
app.disableHardwareAcceleration()

void app.whenReady().then(async () => {
  if (process.platform === 'darwin') app.dock.hide()
  const window = new BrowserWindow({ show: false, width: Number(process.env.UI_TEST_WIDTH ?? 720), height: 900, useContentSize: true, webPreferences: { sandbox: true } })
  window.webContents.on('console-message', (_event, _level, message) => console.error(message))
  await window.loadURL(process.argv[2])
  window.webContents.debugger.attach('1.3')
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
  const output = await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    let attempts = 0
    const check = () => {
      if (window.uiTestResult) resolve(window.uiTestResult)
      else if (++attempts > 1000) reject(new Error('테스트 결과를 기다리는 시간이 초과되었습니다.'))
      else setTimeout(check, 20)
    }
    check()
  })`)
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  output.reducedMotion = await window.webContents.executeJavaScript(`(() => {
    const fill = document.querySelector('#progress .progress-indeterminate')
    const style = getComputedStyle(fill)
    return { animationName: style.animationName, backgroundImage: style.backgroundImage }
  })()`)
  window.webContents.debugger.detach()
  output.width = await window.webContents.executeJavaScript('window.innerWidth')
  console.log(JSON.stringify(output))
  window.destroy()
  app.exit(0)
}).catch((error) => {
  console.error(error)
  app.exit(1)
})
