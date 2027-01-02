import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

const electronPath: unknown = createRequire(import.meta.url)('electron')
const supported = ['darwin', 'win32'].includes(process.platform) && typeof electronPath === 'string' && existsSync(electronPath)

interface Rect { left: number; right: number; top: number; bottom: number; width: number; height: number }
interface State { tab: string | null; picked: string | null; marks: number; section: Rect | null; panel: Rect; inspector: Rect | null; drawer: boolean; popover: Rect | null; scrolls: boolean; scrollTop: number | null; focused: string | null; inside: boolean; playing: boolean; saves: object[]; viewport: { width: number; height: number } }
interface Result { remake: Array<{ items: string[][]; active: string | null; remakes: string[] }>; targets: Record<string, string | null>; picks: Record<'background' | 'lyrics' | 'wide', State>; places: Record<string, State>; closed: State; chosen: State; sound: State; sourced: State; spaced: State; wrapped: State; outside: State; failed: { button: string | null; message: string | null }; drawer: Record<'start' | 'end' | 'tabbed' | 'back' | 'titled' | 'first' | 'second', State>; noteless: Record<'opened' | 'turned', State> }

function expectPlaced({ popover, inspector, viewport, inside }: State, name: string): void {
  expect(popover, name).not.toBeNull()
  expect(popover!.left, name).toBeGreaterThanOrEqual(inspector!.left)
  expect(popover!.right, name).toBeLessThanOrEqual(inspector!.right)
  expect(popover!.top, name).toBeGreaterThanOrEqual(0)
  expect(popover!.bottom, name).toBeLessThanOrEqual(viewport.height)
  expect(popover!.height, name).toBeGreaterThan(150)
  expect(inside, name).toBe(true)
}

it.skipIf(!supported)('Electron에서 미리보기의 영역을 눌러 고르고, 목록 팝오버를 마우스와 키보드로 쓴다', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'thebooth-pick-ui-'))
  const server = await createServer({ configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent', resolve: { alias: [{ find: /^jassub$/, replacement: resolve('tests/fixtures/jassubMock.ts') }, { find: '@shared', replacement: resolve('src/shared') }, { find: '@', replacement: resolve('src/renderer/src') }] }, plugins: [react(), tailwindcss()], server: { host: '127.0.0.1', port: 0 } })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string' || typeof electronPath !== 'string') throw new Error('시험 환경을 열 수 없습니다.')
    const { stdout } = await promisify(execFile)(electronPath, [resolve('tests/fixtures/pickPopover.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/pickPopover.html`], { timeout: 90000, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary } })
      .catch((error: { message: string; stderr?: string }) => { throw new Error(`${error.message}\n${error.stderr ?? ''}`) })
    const { remake, targets, picks, places, closed, chosen, sound, sourced, spaced, wrapped, outside, failed, drawer, noteless } = JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as Result
    if (process.env.PICK_DEBUG) console.log(JSON.stringify({ targets, picks, places, closed, chosen, sound, sourced, spaced, wrapped, outside, failed, drawer, noteless }, null, 1))
    const items = [['보컬 분리', '가사도 다시 맞춰요. 직접 고친 타이밍과 음정은 남아요.'], ['가사 정렬', '내용을 바꾼 줄은 고친 타이밍이 사라져요.']]
    expect(remake).toEqual([
      { items, active: '보컬 분리', remakes: [] }, { items: [], active: '다시 만들기', remakes: [] },
      { items, active: '보컬 분리', remakes: [] }, { items, active: '가사 정렬', remakes: [] },
      { items: [], active: '다시 만들기', remakes: ['lyrics'] }
    ])
    expect(targets).toEqual({ corner: '배경 고르기', side: '배경 고르기', lyrics: '가사 고르기', wide: '아래 비주얼라이저 고르기', below: '배경 고르기' })
    for (const [state, name] of [[picks.background, '배경'], [picks.lyrics, '가사'], [picks.wide, '아래']] as const) {
      expect(state).toMatchObject({ tab: '화면', picked: name, marks: 1, popover: null })
      expect(state.section!.top, name).toBeGreaterThanOrEqual(state.panel.top - 1)
      expect(state.section!.top, name).toBeLessThan(state.panel.bottom)
    }
    for (const [name, state] of Object.entries(places)) expectPlaced(state, name)
    expect(places['왼쪽 center'].scrolls).toBe(true)
    expect(closed).toMatchObject({ popover: null, focused: '아래 비주얼라이저 고르기, 지금 Pitch Bars' })
    expectPlaced(chosen, '고른 뒤')
    expect(chosen.saves).toEqual([{ export_defaults: { square_view: 'keys' } }])
    expect(chosen.focused).toBe('Keys')
    expect(chosen.scrollTop).toBeGreaterThan(0)
    expect(sound).toMatchObject({ focused: 'both', inside: true, saves: chosen.saves })
    expect(sourced.focused).toBe('mr')
    expect(sourced.saves.at(-1)).toEqual({ export_defaults: { square_source: 'mr' } })
    expect(spaced).toMatchObject({ focused: '왼쪽 외곽선', playing: false })
    expect(spaced.saves.at(-1)).toEqual({ export_defaults: { outlines_off: ['square'] } })
    expectPlaced(spaced, '외곽선을 끈 뒤')
    expect(wrapped.focused).toBe('Off')
    expect(wrapped.saves.at(-1)).toEqual({ export_defaults: { square_view: 'off', square_source: null } })
    expectPlaced(wrapped, '키보드로 고른 뒤')
    expect(outside).toMatchObject({ popover: null, picked: '가사', marks: 1 })
    expect(failed).toEqual({ button: '전체 화면', message: null })
    expectPlaced(drawer.start, '서랍 위쪽')
    expectPlaced(drawer.end, '서랍 아래쪽')
    expect(drawer.tabbed).toMatchObject({ inside: true, drawer: true })
    expect(drawer.back).toMatchObject({ inside: true, drawer: true })
    expect(drawer.back.focused).not.toBe(drawer.tabbed.focused)
    expect(drawer.titled).toMatchObject({ inside: true, drawer: true })
    expect(drawer.first).toMatchObject({ popover: null, drawer: true })
    expect(drawer.first.focused).toContain('왼쪽 비주얼라이저 고르기')
    expect(drawer.second).toMatchObject({ inspector: null, focused: '설정' })
    expect(noteless.opened).toMatchObject({ inside: true, saves: [] })
    expect(noteless.turned).toMatchObject({ inside: true, focused: '맨 위 외곽선', saves: [{ export_defaults: { outlines_off: ['wide'] } }] })
  } finally {
    await server.close()
    await rm(temporary, { recursive: true, force: true })
  }
}, 120000)
