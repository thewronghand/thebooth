import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'

app.setPath('userData', join(process.env.UI_TEST_TMP, 'electron'))
app.setPath('sessionData', join(process.env.UI_TEST_TMP, 'electron-session'))
app.disableHardwareAcceleration()
void app.whenReady().then(async () => {
  if (process.platform === 'darwin') app.dock.hide()
  const window = new BrowserWindow({ show: false, width: 1100, height: 400, useContentSize: true, webPreferences: { sandbox: true } })
  window.webContents.on('console-message', (_event, _level, message) => console.error(message))
  await window.loadURL(process.argv[2])
  await window.webContents.executeJavaScript('window.timelineReady()')
  window.webContents.debugger.attach('1.3')
  const state = async () => { await new Promise((resolve) => setTimeout(resolve, 60)); return window.webContents.executeJavaScript('window.timelineState()') }
  const send = (type, x, y, buttons) => window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 })
  const key = async (name, code) => { for (const type of ['rawKeyDown', 'keyUp']) await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code }); return state() }
  async function click(at) { await send('mousePressed', ...at, 1); await send('mouseReleased', ...at, 0); return state() }
  async function drag(from, to) {
    await send('mousePressed', ...from, 1)
    await send('mouseMoved', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, 1)
    await send('mouseMoved', ...to, 1)
    const during = await state()
    await send('mouseReleased', ...to, 0)
    return { during, after: await state() }
  }
  const { track } = await state()
  const at = (time) => track.x + time / 10 * track.width
  const middle = (block) => [block.x + block.width / 2, block.y + block.height / 2]
  const marquee = await drag([at(0.5), track.y + track.height - 3], [at(4.5), track.y + 3])
  const second = middle(marquee.after.blocks[1])
  const group = await drag(second, [second[0] + at(0.5) - at(0), second[1]])
  await window.webContents.executeJavaScript('window.timelineFocus(1)')
  const picked = await click(middle(group.after.blocks[3]))
  const arrow = await key('ArrowRight', 39)
  const outside = await drag([at(0.5), track.y + track.height - 3], [at(4), track.y - 40])
  const escaped = await key('Escape', 27)
  const cleared = await click([at(9), track.y + track.height / 2])
  const keptFocus = await window.webContents.executeJavaScript('window.timelineProbe()')
  const third = middle(cleared.blocks[2])
  const snapped = await drag(third, [third[0] - (at(2) - at(0)) + 5, third[1]])
  const again = middle(snapped.after.blocks[2])
  const overlapped = await drag(again, [again[0] - (at(0.5) - at(0)), again[1]])
  await window.loadURL(`${process.argv[2]}?duration=240`)
  await window.webContents.executeJavaScript('window.timelineReady()')
  await window.webContents.executeJavaScript('window.timelineFit()')
  const song = (await state()).track
  const all = await drag([song.x + song.width - 3, song.y + song.height - 3], [song.x + 3, song.y + 3])
  const narrow = middle(all.after.blocks[10])
  const songGroup = await drag(narrow, [narrow[0] + 12, narrow[1]])
  const edge = songGroup.after.blocks[10]
  const songEdge = await drag([edge.x + 1, edge.y + edge.height / 2], [edge.x + 13, edge.y + edge.height / 2])
  const alone = await key('Escape', 27)
  const single = middle(alone.blocks[20])
  const songSingle = await drag([single[0] - 2, single[1]], [single[0] + 4, single[1]])
  await window.loadURL(process.argv[2])
  await window.webContents.executeJavaScript('window.timelineReady()')
  await click(middle((await state()).blocks[3]))
  const noteBar = async () => { await state(); return window.webContents.executeJavaScript('window.timelineNoteBar()') }
  const noteBars = [await noteBar()]
  await window.webContents.executeJavaScript(`window.timelinePress('음절 줄 확대')`)
  noteBars.push(await noteBar())
  const tools = async () => { await state(); return window.webContents.executeJavaScript('window.timelineSyllableTools()') }
  const hover = async (point) => { await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point[0], y: point[1] }); return tools() }
  const syllableTools = { away: await hover([5, 5]) }
  syllableTools.over = await hover(syllableTools.away.row)
  await hover(syllableTools.over.zoomIn)
  await click(syllableTools.over.zoomIn)
  syllableTools.clicked = await tools()
  syllableTools.left = await hover([5, 5])
  await key('ArrowRight', 39)
  syllableTools.typed = await tools()
  await window.webContents.executeJavaScript(`document.querySelector('[aria-label="4번째 블록 끝 늘이기"]').focus()`)
  await key('Tab', 9)
  syllableTools.tabbed = await tools()
  await window.loadURL(process.argv[2])
  await window.webContents.executeJavaScript('window.timelineReady()')
  await click(middle((await state()).blocks[3]))
  for (let press = 0; press < 5; press += 1) await window.webContents.executeJavaScript(`window.timelinePress('음절 줄 확대')`)
  const coveredAway = await hover([5, 5])
  const coveredTools = { away: coveredAway, over: await hover(coveredAway.row), place: await window.webContents.executeJavaScript('window.timelineDistributePlace()') }
  await window.loadURL(`${process.argv[2]}?compact=short&last=${80 / track.width * 10},${(track.width - 70) / track.width * 10}`)
  await window.webContents.executeJavaScript('window.timelineReady()')
  await click(middle((await state()).blocks[3]))
  const shortTools = await window.webContents.executeJavaScript('window.timelineToolBoxes()')
  await window.loadURL(process.argv[2])
  await window.webContents.executeJavaScript('window.timelineReady()')
  const tip = async (wait) => { await new Promise((resolve) => setTimeout(resolve, wait)); return window.webContents.executeJavaScript('window.timelineTooltip()') }
  const other = middle((await state()).blocks[1])
  await send('mouseMoved', ...other, 0)
  const blockTips = { hovered: await tip(800) }
  await send('mousePressed', ...other, 1)
  blockTips.pressed = await tip(800)
  await send('mouseMoved', other[0] + 20, other[1], 1)
  blockTips.dragged = await tip(800)
  await send('mouseReleased', other[0] + 20, other[1], 0)
  await key('Tab', 9)
  const focusRing = await window.webContents.executeJavaScript('window.timelineFocusRing(2)')
  const regrouped = await drag([at(0.5), track.y + track.height - 3], [at(4.5), track.y + 3])
  await key('Tab', 9)
  const tooltip = await tip(300)
  const focusEscape = { before: regrouped.after, tooltip, after: await key('Escape', 27) }
  window.webContents.debugger.detach()
  const result = JSON.stringify({ keptFocus, marquee, group, picked, arrow, outside, escaped, cleared, snapped, overlapped, all, songGroup, songEdge, alone, songSingle, noteBars, syllableTools, coveredTools, shortTools, blockTips, focusRing, focusEscape })
  await new Promise((written) => process.stdout.write(result, written))
  window.destroy(); app.exit(0)
}).catch((error) => { console.error(error); app.exit(1) })
