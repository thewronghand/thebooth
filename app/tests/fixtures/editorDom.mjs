import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'

app.setPath('userData', join(process.env.UI_TEST_TMP, 'electron'))
app.setPath('sessionData', join(process.env.UI_TEST_TMP, 'electron-session'))
app.disableHardwareAcceleration()
void app.whenReady().then(async () => {
  if (process.platform === 'darwin') app.dock.hide()
  const window = new BrowserWindow({ show: false, width: 1100, height: 760, useContentSize: true, webPreferences: { sandbox: true } })
  window.webContents.on('console-message', (_event, _level, message) => console.error(message))
  await window.loadURL(process.argv[2])
  await window.webContents.executeJavaScript('window.editorReady()')
  async function lowestWithMonitor(width, low, high) {
    while (high - low > 1) {
      const height = Math.floor((low + high) / 2)
      window.setContentSize(width, height)
      if (await window.webContents.executeJavaScript(`window.editorProbe(${height})`)) high = height
      else low = height
    }
    return high
  }
  const high = await lowestWithMonitor(1100, 488, 760)
  const flips = []
  for (let height = 645; height <= 705; height += 12) {
    window.setContentSize(1100, height)
    flips.push(await window.webContents.executeJavaScript(`window.editorFlips(${height})`))
  }
  const tight = await lowestWithMonitor(1400, 640, 760) + 2
  window.setContentSize(1400, tight)
  const mixerGrow = await window.webContents.executeJavaScript(`window.editorMixerGrow(${tight})`)
  window.setContentSize(1100, high)
  if (!await window.webContents.executeJavaScript(`window.editorProbe(${high})`)) throw new Error('인스펙터 경계 높이를 찾지 못했습니다.')
  const stability = await window.webContents.executeJavaScript('window.editorStability()')
  window.setContentSize(1100, 760)
  const wide = await window.webContents.executeJavaScript('window.editorWide()')
  window.setContentSize(1600, 1100)
  const large = await window.webContents.executeJavaScript('window.editorLarge()')
  window.setContentSize(720, 520)
  const compact = await window.webContents.executeJavaScript('window.editorCompact()')
  const heights = []
  for (const height of [560, 600, 639, 640, 680]) {
    window.setContentSize(720, height)
    heights.push(await window.webContents.executeJavaScript(`window.editorMeasure(${height})`))
  }
  window.setContentSize(720, 488)
  const narrowLayout = await window.webContents.executeJavaScript('window.editorNarrowStart()')

  window.webContents.debugger.attach('1.3')
  const state = () => window.webContents.executeJavaScript('window.editorPointerState()')
  const send = (type, point, buttons = 0) => window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...point, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
  await send('mouseMoved', narrowLayout.point)
  const lockTooltip = await window.webContents.executeJavaScript('window.editorTooltip()')
  async function drag(kind, delta) {
    const point = await window.webContents.executeJavaScript(`window.editorPointerTarget('${kind}')`)
    await send('mouseMoved', point)
    await send('mousePressed', point, 1)
    const down = await state()
    await send('mouseMoved', { x: point.x + delta, y: point.y }, 1)
    const moved = await state()
    await send('mouseReleased', { x: point.x + delta, y: point.y })
    await new Promise((resolve) => setTimeout(resolve, 50))
    return { down, moved, up: await state() }
  }
  const jitter = await drag('body', 2)
  await window.webContents.executeJavaScript('window.editorCloseDrawer()')
  await new Promise((resolve) => setTimeout(resolve, 50))
  const body = await drag('body', 18)
  const start = await drag('start', 8)
  const end = await drag('end', 8)
  window.webContents.debugger.detach()
  const narrow = await window.webContents.executeJavaScript('window.editorNarrowFinish()')
  console.log(JSON.stringify({ stability, flips, mixerGrow, threshold: high, wide, large, compact, heights, narrowLayout, lockTooltip, jitter, body, start, end, narrow }))
  window.destroy(); app.exit(0)
}).catch((error) => { console.error(error); app.exit(1) })
