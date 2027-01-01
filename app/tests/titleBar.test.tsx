import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openAppMenu, paintWindow, reportWindow, showTitle, TITLE_BAR_HEIGHT, TITLE_BAR_OPTIONS } from '@main/titleBar'
import { hexColor } from '@/features/theme/windowColors'
import { watchFullScreen } from '@/features/titleBar/fullScreen'
import { watchWindowTitle } from '@/features/titleBar/windowTitle'
import { TitleBar } from '@/features/titleBar/TitleBar'
import { isWindowColors } from '@shared/titleBar'

afterEach(() => { vi.unstubAllGlobals() })

const RENDERER = 'src/renderer/src'

describe('메인 프로세스의 제목 줄', () => {
  it('OS 제목 줄을 숨기고 창 버튼 자리는 줄 높이에 맞춘다', () => {
    expect(TITLE_BAR_OPTIONS).toEqual({ titleBarStyle: 'hidden', titleBarOverlay: { height: 32 } })
    expect(readFileSync('src/main/createWindow.ts', 'utf8')).toContain('...TITLE_BAR_OPTIONS,')
  })

  it('테마 색으로 창 배경을 칠하고, 창 버튼 색은 맥이 아닐 때만 바꾼다', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      const target = { setBackgroundColor: vi.fn(), setTitleBarOverlay: vi.fn() }
      paintWindow(target, platform, { surface: '#0c0a07', titleBar: '#3a1c6e', titleBarText: '#ffd58a' })
      expect(target.setBackgroundColor).toHaveBeenCalledWith('#0c0a07')
      expect(target.setTitleBarOverlay.mock.calls).toEqual(platform === 'darwin' ? [] : [[{ color: '#3a1c6e', symbolColor: '#ffd58a' }]])
    }
  })

  it('색은 여섯 자리 16진수만 받는다', () => {
    expect(isWindowColors({ surface: '#0c0a07', titleBar: '#3a1c6e', titleBarText: '#ffd58a' })).toBe(true)
    for (const wrong of [null, 'x', {}, { surface: '#0c0a07' }, { surface: '#0c0a07', titleBarText: '#ffd58a' }, { surface: 'red', titleBar: '#3a1c6e', titleBarText: '#ffd58a' }, { surface: '#0c0a07', titleBar: 'red', titleBarText: '#ffd58a' }, { surface: '#0c0a07', titleBar: '#3a1c6e', titleBarText: 'oklch(1 0 0)' }]) expect(isWindowColors(wrong)).toBe(false)
    expect(hexColor([12, 10, 7, 255])).toBe('#0c0a07')
  })

  it('전체 화면을 켜고 끌 때와 화면을 다시 불러왔을 때 상태를 알리고, 다시 불러온 화면에는 지금 제목도 알린다', () => {
    const listeners = new Map<string, () => void>()
    const on = (event: string, listener: () => void) => { listeners.set(event, listener) }
    const send = vi.fn()
    let fullScreen = false
    reportWindow({ getTitle: () => '곡.booth • - thebooth', isFullScreen: () => fullScreen, on, webContents: { on, send } })
    listeners.get('enter-full-screen')!()
    listeners.get('leave-full-screen')!()
    fullScreen = true
    listeners.get('did-finish-load')!()
    expect(send.mock.calls).toEqual([['window:full-screen', true], ['window:full-screen', false], ['window:full-screen', true], ['window:title', '곡.booth • - thebooth']])
  })

  it('창 제목과 줄의 글은 같은 문자열이다', () => {
    const window = { setTitle: vi.fn(), webContents: { send: vi.fn() } }
    showTitle(window, '곡.booth • - thebooth')
    expect(window.setTitle).toHaveBeenCalledWith('곡.booth • - thebooth')
    expect(window.webContents.send).toHaveBeenCalledWith('window:title', '곡.booth • - thebooth')
  })

  it('메뉴는 앱 메뉴를 줄 바로 아래에 띄운다', () => {
    const popup = vi.fn()
    openAppMenu({ popup }, 'window')
    expect(popup).toHaveBeenCalledWith({ window: 'window', x: 0, y: TITLE_BAR_HEIGHT })
    expect(() => openAppMenu(null, 'window')).not.toThrow()
  })
})

describe('화면의 제목 줄', () => {
  const render = (platform: string) => {
    let notify: (title: string) => void = () => {}
    vi.stubGlobal('window', { thebooth: { platform, onWindowTitle: (callback: (title: string) => void) => { notify = callback; return () => {} } } })
    watchWindowTitle('thebooth')
    const before = renderToStaticMarkup(<TitleBar />)
    expect(before).toMatch(/>thebooth<\/span>/)
    notify('곡.booth • - thebooth')
    return renderToStaticMarkup(<TitleBar />)
  }

  it('맥은 가운데 창 제목만, 윈도우는 왼쪽에 메뉴 버튼과 창 제목을 두고, 길면 줄인다', () => {
    expect(render('darwin')).not.toContain('<button')
    expect(render('darwin')).toContain('justify-center')
    expect(render('win32').match(/<button/g)).toHaveLength(1)
    expect(render('win32')).toContain('aria-label="메뉴"')
    for (const platform of ['darwin', 'win32']) expect(render(platform)).toMatch(/class="[^"]*\btruncate\b[^"]*">곡\.booth • - thebooth<\/span>/)
  })

  it('전체 화면이면 문서에 표시를 붙이고, 끝나면 뗀다', () => {
    let notify: (on: boolean) => void = () => {}
    vi.stubGlobal('window', { thebooth: { onFullScreen: (callback: (on: boolean) => void) => { notify = callback; return () => {} } } })
    const root = { toggleAttribute: vi.fn() }
    watchFullScreen(root)
    notify(true); notify(false)
    expect(root.toggleAttribute.mock.calls).toEqual([['data-full-screen', true], ['data-full-screen', false]])
  })

  it('줄은 끌리고, 줄 안 버튼과 떠 있는 목록은 끌리지 않으며, 전체 화면에서는 자리를 비운다', () => {
    const css = readFileSync(join(RENDERER, 'styles.css'), 'utf8')
    expect(css).toMatch(/\n\[data-titlebar\] \{[^}]*app-region: drag;/)
    expect(css).toMatch(/\n\[data-titlebar\] \{[^}]*padding-right: max\(var\(--titlebar-left\), var\(--titlebar-right\)\);/)
    expect(css).toMatch(/\[data-titlebar\] button,\n\.z-floating \{\n {2}app-region: no-drag;/)
    expect(css).toMatch(/:root\[data-full-screen\] \{\n {2}--titlebar-height: 0px;/)
    expect(css).toMatch(/:root\[data-full-screen\] \[data-titlebar\] \{\n {2}display: none;/)
  })

  it('PC 화면은 창 전체가 아니라 줄 아래 높이를 채운다', () => {
    const files = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.tsx') && !/^phone[\\/]/.test(name))
    const classNames = files.flatMap((name) => readFileSync(join(RENDERER, name), 'utf8').match(/'[^'\n]*'|"[^"\n]*"/g) ?? [])
    const fullScreenOnly = ["'fixed inset-0 z-50 flex items-center justify-center bg-black'", "'relative aspect-video w-[min(100vw,calc(100vh*16/9))] overflow-hidden text-sm'", "'relative aspect-[6/13] w-[min(100vw,calc(100vh*6/13))] overflow-hidden text-sm'"]
    const layers = classNames.filter((text) => /\bfixed inset-(?:y-)?0\b/.test(text) && !fullScreenOnly.includes(text))
    expect(layers.length).toBeGreaterThan(0)
    expect(layers.filter((text) => !text.includes('top-(--titlebar-height)'))).toEqual([])
    expect(classNames.filter((text) => /\bh-screen\b|\dvh\b/.test(text) && !fullScreenOnly.includes(text))).toEqual([])
  })

  it('PC 앱은 켤 때 줄을 오류 화면 바깥에 두고, 창 색과 전체 화면 상태를 맞춘다', () => {
    const main = readFileSync(join(RENDERER, 'main.tsx'), 'utf8')
    expect(main).toMatch(/syncAppIcon\(look\)\nsyncWindowColors\(\)\nwatchFullScreen\(\)\nwatchWindowTitle\(\)/)
    expect(main).toContain('<TitleBar /></ErrorBoundary><CrashBoundary>')
  })
})
