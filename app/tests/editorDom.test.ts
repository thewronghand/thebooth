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
import { LAYOUT_SPECS } from '@main/windowLayout'

const electronPath: unknown = createRequire(import.meta.url)('electron')
const supported = ['darwin', 'win32'].includes(process.platform) && typeof electronPath === 'string' && existsSync(electronPath)

it.skipIf(!supported)('Electron에서 좁은 창의 배치와 실제 포인터 끌기를 확인한다', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'thebooth-editor-ui-'))
  const server = await createServer({ configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent', resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } }, plugins: [react(), tailwindcss()], server: { host: '127.0.0.1', port: 0 } })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string' || typeof electronPath !== 'string') throw new Error('시험 환경을 열 수 없습니다.')
    const { stdout } = await promisify(execFile)(electronPath, [resolve('tests/fixtures/editorDom.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/editorDom.html`], { timeout: 90000, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary } })
      .catch((error: { message: string; stderr?: string }) => { throw new Error(`${error.message}\n${error.stderr ?? ''}`) })
    const result = JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as { panelCrash: { crashed: { alerts: string[]; timeline: boolean; dirty: boolean }; recovered: boolean }; modes: Record<'practice' | 'arrow' | 'edit' | 'making' | 'made', { practicing: boolean; focused: string | null }>; title: Record<'edited' | 'saved' | 'hovered' | 'cancelled' | 'left' | 'tabbed' | 'blurred' | 'failed' | 'abandoned', TitleState>; drawerEscape: { tooltip: { text: string } | null; before: boolean; after: boolean }; separators: Record<string, { hovered: Separator; pressed: Separator }>; truncated: Truncated[]; stability: { before: { focused: boolean; headerHeight: number }; after: { focused: boolean; connected: boolean; monitor: boolean; drawer: boolean; headerHeight: number } }; flips: number[]; mixerGrow: boolean[]; threshold: number; boundary: number; wide: { width: number; timelineWidth: number; timelineBottom: number; canvasCount: number; inspectorWidth: number; layout: Layout; update: { index: number; span: number[] } }; large: Layout; compact: Layout; heights: { height: number; layout: Layout }[]; narrowLayout: { automatic: Layout }; fullscreen: Record<'windowed' | 'full' | 'restored' | 'escaped', { stage: Rect; viewport: { width: number; height: number } }> & { trapped: string | null }; jitter: Drag; body: Drag; start: Drag; end: Drag; narrowBusy: { before: number; after: number; monitor: boolean; idleOverflow: number }; narrow: { width: number; height: number; timelineWidth: number; timelineBottom: number; syllablesBottom: number; drawerHeight: number; returnedFocus: string; steps: string; inputLabel: string } }
    expect(result.panelCrash).toEqual({ crashed: { alerts: ['화면 설정을 표시하지 못했습니다.'], timeline: true, dirty: true }, recovered: true })
    expect(result.title.edited).toMatchObject({ editing: true, focused: true, tooltip: null })
    expect(result.title.saved).toMatchObject({ editing: false, focused: true, tooltip: null })
    expect(result.title.saved.savedTitles).toEqual([result.title.saved.shown])
    expect(result.title.saved.shown).toContain(' 새 이름')
    expect(result.title.hovered.tooltip).toBe('클릭하여 편집')
    expect(result.title.cancelled).toMatchObject({ editing: false, focused: true, tooltip: null, savedTitles: result.title.saved.savedTitles })
    expect(result.title.left).toMatchObject({ focused: false, tooltip: '시작 화면' })
    expect(result.title.tabbed).toMatchObject({ focused: true, tooltip: '클릭하여 편집' })
    const [first] = result.title.saved.savedTitles
    expect(result.title.blurred).toMatchObject({ editing: false, shown: `${first} 벗어남`, savedTitles: [first, `${first} 벗어남`] })
    expect(result.title.failed).toMatchObject({ editing: true, savedTitles: [first, `${first} 벗어남`, `${first} 벗어남 실패`] })
    expect(result.title.abandoned).toMatchObject({ editing: false, shown: `${first} 벗어남` })
    expect(result.title.abandoned.savedTitles).toHaveLength(3)
    expect(result.modes).toEqual({
      practice: { practicing: true, focused: '연습' }, arrow: { practicing: true, focused: '연습' }, edit: { practicing: false, focused: '편집' },
      making: { practicing: false, focused: '편집' }, made: { practicing: false, focused: '편집' }
    })
    expect(result.drawerEscape.tooltip).not.toBeNull()
    expect(result.drawerEscape).toMatchObject({ before: true, after: false })
    for (const { hovered, pressed } of Object.values(result.separators)) {
      expect(hovered.separator).toEqual(hovered.frame)
      expect(hovered.tooltip?.text).toBe('끌어서 크기 조절 · 두 번 눌러 기본값')
      expect(pressed.tooltip).toBeNull()
    }
    const inspectorEdge = result.separators['인스펙터 폭 조절'].hovered
    expect(inspectorEdge.separator.width).toBe(8)
    expect(inspectorEdge.separator.left - inspectorEdge.tooltip!.right).toBeGreaterThanOrEqual(0)
    expect(inspectorEdge.separator.left - inspectorEdge.tooltip!.right).toBeLessThan(12)
    const timelineEdge = result.separators['타임라인 높이 조절'].hovered
    expect(timelineEdge.separator.height).toBe(8)
    expect(timelineEdge.separator.top - timelineEdge.tooltip!.bottom).toBeGreaterThanOrEqual(0)
    expect(timelineEdge.separator.top - timelineEdge.tooltip!.bottom).toBeLessThan(12)
    const [short, roomy] = result.truncated
    for (const box of [short, roomy]) {
      expect(box.neighbor.width).toBe(40)
      expect(box.neighbor.right).toBeLessThanOrEqual(box.host.right + 0.1)
      expect(box.text.right).toBeLessThanOrEqual(box.neighbor.left + 0.1)
      expect(box.status.width).toBeCloseTo(box.host.width - 40, 0)
      expect(box.text.width).toBeCloseTo(box.status.width, 0)
    }
    expect(short.clipped).toBe(true)
    expect(short.tooltip).toMatchObject({ text: '/Users/me/projects/a-very-long-folder-name-without-any-spaces-at-all/another-long-folder-name/곡.booth', overflow: 0 })
    expect(roomy.clipped).toBe(false)
    expect(roomy.tooltip).toBeNull()
    expect(result.flips).toEqual([0, 0, 0, 0, 0, 0])
    expect(result.mixerGrow).toEqual([true, false, true])
    expect(result.stability.before.focused).toBe(true)
    expect(result.stability.after).toMatchObject({ focused: true, connected: true, monitor: true, drawer: false })
    expect(result.stability.after.headerHeight).toBe(result.stability.before.headerHeight)
    expect(result.threshold).toBeGreaterThan(488)
    expect(result.boundary).toBeGreaterThan(488)
    expect(result.boundary).toBeLessThan(760)
    expect(result.wide.width).toBe(1100)
    expect(result.wide.timelineWidth).toBeGreaterThan(1090)
    expect(result.wide.timelineBottom).toBeLessThanOrEqual(760)
    expect(result.wide.canvasCount).toBe(4)
    expect(result.wide.inspectorWidth).toBe(320)
    expect(result.wide.layout.monitor).not.toBeNull()
    expectSeparated(result.wide.layout)
    expect(result.wide.update.index).toBe(0)
    expect(result.wide.update.span[0]).toBeCloseTo(1.55)
    expect(result.large.monitor?.height).toBeGreaterThan(337.5)
    expect(result.large.monitor!.width / result.large.monitor!.height).toBeCloseTo(16 / 9, 1)
    expect(result.large.detail.height).toBeCloseTo(220, 0)
    expect(result.large.timeline.height - result.wide.layout.timeline.height).toBeCloseTo(result.large.detail.height - result.wide.layout.detail.height, 0)
    expectSeparated(result.large)
    expectSeparated(result.compact)
    expect(result.compact.monitor).toBeNull()
    expectCollapsed(result.compact)
    for (const { height, layout } of result.heights) {
      expectSeparated(layout)
      expect(layout.detail.height).toBeGreaterThanOrEqual(80)
      expect(layout.timeline.bottom).toBeLessThanOrEqual(height + 0.1)
      if (layout.monitor) expect(layout.monitor.height).toBeGreaterThanOrEqual(160)
      else expectCollapsed(layout)
    }
    const { windowed, full, trapped, restored, escaped } = result.fullscreen
    expect(full.stage.width).toBeCloseTo(Math.min(full.viewport.width, full.viewport.height * 16 / 9), 0)
    expect(full.stage.width / full.stage.height).toBeCloseTo(16 / 9, 1)
    expect(full.stage.left + full.stage.right).toBeCloseTo(full.viewport.width, 0)
    expect(full.stage.top + full.stage.bottom).toBeCloseTo(full.viewport.height, 0)
    expect(trapped).toBe('전체 화면 끝내기')
    expect(restored.stage).toEqual(windowed.stage)
    expect(escaped.stage).toEqual(windowed.stage)
    expect(result.narrowLayout.automatic.monitor).toBeNull()
    expect(result.narrowLayout.automatic.minimap.height).toBeGreaterThanOrEqual(56)
    expectCollapsed(result.narrowLayout.automatic)
    expect(result.jitter.down.drawer).toBe(false)
    expect(result.jitter.down.captureActive).toBe(true)
    expect(result.jitter.up).toMatchObject({ drawer: true, dirty: false })
    expect(result.body.down.drawer).toBe(false)
    expect(result.body.down.captureActive).toBe(true)
    expect(result.body.moved.drawer).toBe(false)
    expect(result.body.up).toMatchObject({ drawer: false, dirty: true })
    expect(result.body.up.start).toBeGreaterThan(result.jitter.up.start)
    expect(result.start.up.start).toBeGreaterThan(result.body.up.start)
    expect(result.end.up.end, JSON.stringify({ body: result.body, start: result.start, end: result.end })).toBeGreaterThan(result.start.up.end)
    expect(result.start.down).toMatchObject({ captureActive: true, pointerTarget: '1번째 블록 시작 늘이기' })
    expect(result.end.down).toMatchObject({ captureActive: true, pointerTarget: '1번째 블록 끝 늘이기' })
    expect(result.end.up.captures).toBeGreaterThanOrEqual(4)
    expect(result.start.up.drawer).toBe(false)
    expect(result.end.up.drawer).toBe(false)
    const titleBarHeight = 32
    const smallest = { width: LAYOUT_SPECS.editor.minWidth, height: LAYOUT_SPECS.editor.minHeight - titleBarHeight }
    expect(result.narrow).toMatchObject({ ...smallest, returnedFocus: '설정' })
    expect(result.narrow.timelineWidth).toBeGreaterThan(710)
    expect(result.narrow.timelineBottom).toBeLessThanOrEqual(smallest.height)
    expect(result.narrow.syllablesBottom).toBeLessThanOrEqual(smallest.height)
    expect(result.narrowBusy).toMatchObject({ monitor: false, idleOverflow: 0 })
    expect(result.narrowBusy.before).toBeGreaterThan(smallest.height)
    expect(result.narrowBusy.after).toBeLessThanOrEqual(smallest.height)
    expect(result.narrow.drawerHeight).toBe(smallest.height)
    expect(result.narrow.steps).toBe('')
    expect(result.narrow.inputLabel).toBe('입력')
  } finally {
    await server.close()
    await rm(temporary, { recursive: true, force: true })
  }
}, 120000)

interface Rect { left: number; right: number; top: number; bottom: number; height: number; width: number }
interface Box extends Rect { left: number; right: number }
interface TitleState { editing: boolean; focused: boolean; tooltip: string | null; shown: string; savedTitles: string[] }
interface Separator { separator: Box; frame: Box; tooltip: Box & { text: string } | null }
interface Truncated { host: Box; status: Box; text: Box; neighbor: Box; clipped: boolean; tooltip: Box & { text: string; overflow: number } | null }
interface Layout { monitor: Rect | null; header: Rect; controls: Rect; mixer: Rect; mixerOverflow: boolean; timeline: Rect; minimap: Rect; detail: Rect }
interface PointerState { start: number; end: number; captures: number; captureActive: boolean; pointerTarget: string; drawer: boolean; dirty: boolean }
interface Drag { down: PointerState; moved: PointerState; up: PointerState }

function expectSeparated(layout: Layout): void {
  if (layout.monitor) expect(layout.monitor.bottom).toBeLessThanOrEqual(layout.controls.top + 0.1)
  expect(layout.controls.bottom).toBeLessThanOrEqual(layout.mixer.top + 0.1)
  expect(layout.mixer.bottom).toBeLessThanOrEqual(layout.timeline.top + 0.1)
  expect(layout.mixerOverflow).toBe(false)
}

function expectCollapsed(layout: Layout): void {
  expectSeparated(layout)
  expect(layout.controls.top - layout.header.bottom).toBeLessThanOrEqual(8)
  expect(layout.timeline.top - layout.mixer.bottom).toBeLessThanOrEqual(8)
  expect(layout.detail.height).toBeGreaterThanOrEqual(80)
}
