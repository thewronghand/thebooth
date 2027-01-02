import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'

app.setPath('userData', join(process.env.UI_TEST_TMP, 'electron'))
app.setPath('sessionData', join(process.env.UI_TEST_TMP, 'electron-session'))
app.disableHardwareAcceleration()
void app.whenReady().then(async () => {
  if (process.platform === 'darwin') app.dock.hide()
  const window = new BrowserWindow({ show: false, width: 1100, height: 760, useContentSize: true, webPreferences: { sandbox: true } })
  window.on('show', () => { console.error('시험 창이 화면에 나타났습니다.'); app.exit(1) })
  window.webContents.on('console-message', (_event, _level, message) => console.error(message))
  await window.loadURL(process.argv[2])
  const page = (code) => window.webContents.executeJavaScript(code)
  await page('window.pickReady()')
  window.webContents.debugger.attach('1.3')
  const command = (name, options) => window.webContents.debugger.sendCommand(name, options)
  await command('Emulation.setFocusEmulationEnabled', { enabled: true })
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const state = async (wait = 700) => { await pause(wait); return page('window.pickState()') }
  const click = async (point) => {
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
    for (const type of ['mousePressed', 'mouseReleased']) await command('Input.dispatchMouseEvent', { type, ...point, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 })
  }
  const press = async (name, block = null) => click(await page(`window.pickPoint(${JSON.stringify(name)}, ${JSON.stringify(block)})`))
  const key = async (name, code, { modifiers = 0, text } = {}) => {
    await command('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code: name === ' ' ? 'Space' : name, windowsVirtualKeyCode: code, modifiers, text })
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name === ' ' ? 'Space' : name, windowsVirtualKeyCode: code, modifiers })
  }
  const escape = () => key('Escape', 27)
  const at = (x, y) => page(`window.pickAt(${x}, ${y})`)

  await pause(700)
  const remake = []
  const remakeStep = async (name, code, text) => { await key(name, code, { text }); await pause(300); remake.push(await page('window.remakeState()')) }
  await page("window.pickFocus('다시 만들기')")
  await remakeStep('Enter', 13, '\r')
  await remakeStep('Escape', 27)
  await remakeStep('Enter', 13, '\r')
  await remakeStep('ArrowDown', 40)
  await remakeStep('Enter', 13, '\r')
  const targets = {}
  for (const [name, x, y] of [['corner', 10, 10], ['side', 20, 300], ['lyrics', 640, 300], ['wide', 640, 650], ['below', 20, 650]]) targets[name] = (await at(x, y)).name
  const picks = {}
  for (const [name, x, y] of [['background', 10, 10], ['lyrics', 640, 300], ['wide', 640, 650]]) { await click((await at(x, y)).point); picks[name] = await state() }
  const places = {}
  for (const slot of ['왼쪽', '아래']) for (const block of ['start', 'center', 'end']) {
    await press(`${slot} 비주얼라이저 고르기, 지금`, block)
    places[`${slot} ${block}`] = await state(400)
    await escape(); await pause(300)
  }
  const closed = await state(0)
  await press('왼쪽 비주얼라이저 고르기, 지금', 'center'); await pause(400)
  await press('Keys', 'nearest')
  const chosen = await state()
  await key('Tab', 9)
  const sound = await state(100)
  await key('ArrowLeft', 37)
  const sourced = await state()
  await key('Tab', 9); await key(' ', 32, { text: ' ' })
  const spaced = await state()
  await key('Tab', 9)
  await key('Enter', 13, { text: '\r' })
  const wrapped = await state()
  await click((await at(640, 300)).point)
  const outside = await state()
  await page('window.sceneFails = true')
  await press('왼쪽 비주얼라이저 고르기, 지금', 'center'); await pause(400)
  await press('Keys', 'nearest'); await pause(700)
  await escape(); await pause(300)
  const failed = { button: (await at(1240, 30)).name, message: (await at(640, 20)).name }

  window.setContentSize(720, 528)
  await pause(400)
  if (!(await state(0)).inspector) await press('설정')
  await press('화면'); await pause(200)
  const drawer = {}
  for (const block of ['start', 'end']) {
    await press('왼쪽 비주얼라이저 고르기, 지금', block)
    drawer[block] = await state(400)
    if (block === 'start') { await escape(); await pause(300) }
  }
  for (let turn = 0; turn < 3; turn += 1) await key('Tab', 9)
  drawer.tabbed = await state(100)
  await key('Tab', 9, { modifiers: 8 })
  drawer.back = await state(100)
  await click(await page('window.pickTitle()'))
  await key('Tab', 9)
  drawer.titled = await state(100)
  await escape()
  drawer.first = await state(300)
  await escape()
  drawer.second = await state(300)

  window.setContentSize(1100, 760)
  await window.loadURL(`${process.argv[2]}?noteless`)
  await page('window.pickReady()'); await pause(700)
  await press('화면'); await pause(200)
  await press('맨 위 비주얼라이저 고르기, 지금', 'center')
  const noteless = { opened: await state(400) }
  await key('Tab', 9); await key(' ', 32, { text: ' ' })
  noteless.turned = await state()
  console.log(JSON.stringify({ remake, targets, picks, places, closed, chosen, sound, sourced, spaced, wrapped, outside, failed, drawer, noteless }))
  window.destroy(); app.exit(0)
}).catch((error) => { console.error(error); app.exit(1) })
