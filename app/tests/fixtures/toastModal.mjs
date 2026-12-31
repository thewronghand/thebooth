import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'

app.setPath('userData', join(process.env.UI_TEST_TMP, 'electron'))
app.setPath('sessionData', join(process.env.UI_TEST_TMP, 'electron-session'))
app.disableHardwareAcceleration()
void app.whenReady().then(async () => {
  if (process.platform === 'darwin') app.dock.hide()
  const window = new BrowserWindow({ show: false, width: 1280, height: 700, useContentSize: true, webPreferences: { sandbox: true } })
  window.on('show', () => { console.error('시험 창이 화면에 나타났습니다.'); app.exit(1) })
  window.webContents.on('console-message', (_event, _level, message) => console.error(message))
  await window.loadURL(process.argv[2])
  const page = (code) => window.webContents.executeJavaScript(code)
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const state = async () => { await pause(500); return page('window.toastState()') }
  const show = async (name) => { await page(`window.toastShow('${name}')`); return state() }
  const press = (name) => page(`window.toastPress('${name}')`)

  const sizes = {}
  for (const [width, height] of [[1280, 700], [460, 560]]) {
    window.setContentSize(width, height)
    const views = {}
    for (const view of ['make', 'lyrics', 'short']) {
      await page(`window.toastRender('${view === 'lyrics' ? 'make' : view}')`)
      await pause(400)
      if (view === 'lyrics') await press('다음')
      const before = await state()
      const gpu = await show('gpu')
      await press('자세히 보기'); await pause(1300)
      const after = await state()
      const long = await show('long')
      await press('확인'); await pause(1300)
      views[view] = { before, gpu, after, long }
      await page(`window.toastRender('none')`)
      await pause(400)
    }
    sizes[`${width}x${height}`] = views
  }
  await page(`window.toastRender('make')`)
  const asking = { before: await state(), shown: await show('asking') }
  console.log(JSON.stringify({ sizes, asking }))
  window.destroy(); app.exit(0)
}).catch((error) => { console.error(error); app.exit(1) })
