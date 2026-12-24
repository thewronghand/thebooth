import { app, BrowserWindow, session } from 'electron'
import { join } from 'node:path'

app.setPath('userData', join(process.env.UI_TEST_TMP, 'electron'))
app.setPath('sessionData', join(process.env.UI_TEST_TMP, 'electron-session'))
app.disableHardwareAcceleration()
void app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === 'fullscreen'))
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => permission === 'fullscreen')
  if (process.platform === 'darwin') app.dock.hide()
  const window = new BrowserWindow({ show: false, width: 1100, height: 760, useContentSize: true, webPreferences: { sandbox: true, disableHtmlFullscreenWindowResize: true } })
  for (const event of ['show', 'enter-full-screen']) window.on(event, () => { console.error(`시험 창이 화면에 나타났습니다: ${event}`); app.exit(1) })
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
  const boundary = await lowestWithMonitor(1100, 488, 760)
  window.setContentSize(1100, boundary)
  if (boundary >= 760 || !await window.webContents.executeJavaScript(`window.editorProbe(${boundary})`)) throw new Error(`인스펙터 경계 높이를 찾지 못했습니다(처음 ${high}, 다시 잰 값 ${boundary}).`)
  const stability = await window.webContents.executeJavaScript('window.editorStability()')
  window.setContentSize(1100, 760)
  const wide = await window.webContents.executeJavaScript('window.editorWide()')
  const page = (code) => window.webContents.executeJavaScript(code)
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const send = (type, point, buttons = 0) => window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...point, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
  const key = async (name, code, modifiers = 0) => { for (const type of ['rawKeyDown', 'keyUp']) await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code, modifiers }) }
  const away = { x: 600, y: 200 }
  window.webContents.debugger.attach('1.3')
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  const titleState = async (wait) => { await pause(wait); return page('window.editorTitleState()') }
  async function startTitleEdit() {
    const { point } = await titleState(0)
    await send('mouseMoved', point); await send('mousePressed', point, 1); await send('mouseReleased', point); await send('mouseMoved', away)
    return titleState(100)
  }
  const title = { edited: await startTitleEdit() }
  await window.webContents.debugger.sendCommand('Input.insertText', { text: ' 새 이름' })
  await key('Enter', 13)
  title.saved = await titleState(300)
  await send('mouseMoved', title.saved.point)
  title.hovered = await titleState(300)
  await send('mouseMoved', away)
  await startTitleEdit()
  for (const type of ['keyDown', 'keyUp']) await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 53 })
  title.cancelled = await titleState(300)
  await key('Tab', 9, 8)
  title.left = await titleState(300)
  await key('Tab', 9)
  title.tabbed = await titleState(300)
  const clickAway = async () => { await send('mousePressed', away, 1); await send('mouseReleased', away) }
  await startTitleEdit()
  await window.webContents.debugger.sendCommand('Input.insertText', { text: ' 벗어남' })
  await clickAway()
  title.blurred = await titleState(300)
  await page('window.editorFailTitle(true)')
  await startTitleEdit()
  await window.webContents.debugger.sendCommand('Input.insertText', { text: ' 실패' })
  await clickAway()
  title.failed = await titleState(300)
  await page('window.editorFailTitle(false)')
  await send('mousePressed', title.failed.point, 1); await send('mouseReleased', title.failed.point); await send('mouseMoved', away)
  for (const type of ['keyDown', 'keyUp']) await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 53 })
  title.abandoned = await titleState(300)
  await page('document.activeElement.blur(); window.editorRestoreTitle()')
  const separators = {}
  for (const label of ['인스펙터 폭 조절', '타임라인 높이 조절']) {
    const read = async (wait) => { await pause(wait); return page(`window.editorSeparator('${label}')`) }
    const { point } = await read(0)
    await send('mouseMoved', point)
    const hovered = await read(700)
    await send('mousePressed', point, 1)
    const pressed = await read(700)
    await send('mouseReleased', point); await send('mouseMoved', away)
    separators[label] = { hovered, pressed }
  }
  const truncated = []
  for (const width of [240, 1000]) {
    const box = await page(`window.editorTruncated(${width})`)
    await send('mouseMoved', box.point)
    await pause(300)
    truncated.push({ ...box, tooltip: await page('window.editorTooltipBox()') })
    await send('mouseMoved', { x: 5, y: 5 })
    await pause(100)
  }
  await page('window.editorTruncatedDone()')
  const click = async (point) => { await send('mousePressed', point, 1); await send('mouseReleased', point) }
  const escape = async () => { for (const type of ['keyDown', 'keyUp']) await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 53 }) }
  const changeFullscreen = async (expected, act) => {
    await act()
    return page(`window.editorFullscreen(${expected})`)
  }
  const windowed = await page('window.editorFullscreen(false)')
  const full = await changeFullscreen(true, () => click(windowed.point))
  await key('Tab', 9)
  const trapped = await page('document.activeElement?.getAttribute("aria-label") ?? null')
  const restored = await changeFullscreen(false, () => click(full.point))
  await changeFullscreen(true, () => click(restored.point))
  const escaped = await changeFullscreen(false, escape)
  const changeMode = async (name) => { await click(await page(`window.editorModePoint('${name}')`)); return page(`window.editorMode(${name === '연습'})`) }
  const modes = { practice: await changeMode('연습') }
  await key('ArrowLeft', 37)
  modes.arrow = await page('window.editorMode(true)')
  modes.edit = await changeMode('편집')
  await changeMode('연습')
  await page('window.editorMaking(true)')
  modes.making = await page('window.editorMode(false)')
  await page('window.editorMaking(false)')
  modes.made = await page('window.editorMode(false)')
  const fullscreen = { windowed, full, trapped, restored, escaped }
  window.setContentSize(1600, 1100)
  const large = await window.webContents.executeJavaScript('window.editorLarge()')
  window.setContentSize(720, 520)
  const compact = await window.webContents.executeJavaScript('window.editorCompact()')
  const heights = []
  for (const height of [560, 600, 639, 640, 680]) {
    window.setContentSize(720, height)
    heights.push(await window.webContents.executeJavaScript(`window.editorMeasure(${height})`))
  }
  window.setContentSize(720, 528)
  const narrowLayout = await window.webContents.executeJavaScript('window.editorNarrowStart()')

  const state = () => window.webContents.executeJavaScript('window.editorPointerState()')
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
  const block = await window.webContents.executeJavaScript(`window.editorPointerTarget('body')`)
  await send('mouseMoved', { x: block.x, y: 5 }); await send('mouseMoved', block)
  await pause(800)
  const drawerEscape = { tooltip: await page('window.editorTooltipBox()'), before: (await state()).drawer }
  for (const type of ['keyDown', 'keyUp']) await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 53 })
  await pause(50)
  drawerEscape.after = (await state()).drawer
  const body = await drag('body', 18)
  const start = await drag('start', 8)
  const end = await drag('end', 8)
  window.webContents.debugger.detach()
  const narrowBusy = await window.webContents.executeJavaScript('window.editorNarrowBusy()')
  const narrow = await window.webContents.executeJavaScript('window.editorNarrowFinish()')
  window.setContentSize(1100, 760)
  const panelCrash = await window.webContents.executeJavaScript('window.editorPanelCrash()')
  console.log(JSON.stringify({ panelCrash, narrowBusy, title, separators, truncated, stability, flips, mixerGrow, threshold: high, boundary, modes, wide, large, compact, heights, narrowLayout, fullscreen, jitter, drawerEscape, body, start, end, narrow }))
  window.destroy(); app.exit(0)
}).catch((error) => { console.error(error); app.exit(1) })
