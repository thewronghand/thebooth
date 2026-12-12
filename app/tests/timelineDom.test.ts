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

interface State { focused: string | null; snapLine: boolean; marquee: boolean; blocks: { start: number; end: number; grouped: boolean; y: number; width: number; height: number; filled: boolean }[] }
interface SyllableTools { shown: boolean; floating: boolean; syllable: number }
interface Step { during: State; after: State }

it.skipIf(!supported)('Electron에서 빈 곳을 끌어 블록을 묶어 옮기고, 클립으로 맞닿게 하고, 겹치면 절반 높이로 나누며, 곡 전체를 볼 때도 묶음을 옮기며, 음정 막대가 음절과 같은 자리에 그려지고, 음절 줄 확대·축소는 균등 분배와 함께 음절 옆에 늘 보이고, 옆자리가 모자라면 마우스를 올렸을 때만 줄 안에 보이며 낮은 창에서도 균등 분배와 겹치지 않는다', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'thebooth-timeline-ui-'))
  const server = await createServer({ configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent', resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } }, plugins: [react(), tailwindcss()], server: { host: '127.0.0.1', port: 0 } })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string' || typeof electronPath !== 'string') throw new Error('시험 환경을 열 수 없습니다.')
    const { stdout } = await promisify(execFile)(electronPath, [resolve('tests/fixtures/timelineDom.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/timelineDom.html`], { timeout: 40000, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary } })
    const result = JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as { keptFocus: boolean[]; marquee: Step; group: Step; picked: State; arrow: State; outside: Step; escaped: State; all: Step; songGroup: Step; songEdge: Step; alone: State; songSingle: Step; noteBars: { bar: number[]; syllable: number[] }[]; syllableTools: Record<'away' | 'over' | 'clicked' | 'left' | 'typed' | 'tabbed', SyllableTools>; coveredTools: { away: SyllableTools; over: SyllableTools; place: string | null }; shortTools: (Record<'left' | 'right' | 'top' | 'bottom', number> & { floating: boolean })[]; blockTips: Record<'hovered' | 'pressed' | 'dragged', string | null>; focusRing: { visible: boolean; selected: number; focused: number }; focusEscape: { before: State; tooltip: string | null; after: State }; cleared: State; snapped: Step; overlapped: Step }
    const grouped = (state: State) => state.blocks.map((block) => block.grouped)
    expect(result.marquee.during.marquee).toBe(true)
    expect(result.marquee.after.marquee).toBe(false)
    expect(grouped(result.marquee.after)).toEqual([true, true, true, false])
    expect(result.marquee.after.focused).toBe('상세 타임라인')
    expect(result.group.after.blocks.map((block) => block.start)).toEqual([1.5, 3, 4.5, 7].map((start) => expect.closeTo(start, 1)))
    expect(grouped(result.picked)).toEqual([false, false, false, false]); expect(result.picked.focused).toBe('상세 타임라인')
    expect(result.keptFocus).toEqual([false, false, false])
    expect(result.arrow.blocks).toEqual(result.picked.blocks)
    expect(grouped(result.outside.after)).toEqual([true, true, false, false]); expect(result.outside.after.marquee).toBe(false)
    expect(grouped(result.escaped)).toEqual([false, false, false, false])
    expect(grouped(result.cleared)).toEqual([false, false, false, false])
    expect(result.cleared.blocks.every((block) => block.filled)).toBe(true)
    expect(result.snapped.during.snapLine).toBe(true)
    expect(result.snapped.after.snapLine).toBe(false)
    expect(result.snapped.after.blocks[2].start).toBe(result.snapped.after.blocks[0].end)
    expect(result.snapped.after.blocks[2].height).toBe(result.cleared.blocks[2].height)
    const [first, , third] = result.overlapped.after.blocks
    expect(first.height).toBe(result.cleared.blocks[0].height / 2)
    expect(third.height).toBe(first.height)
    expect(third.y).toBeGreaterThanOrEqual(first.y + first.height)
    expect([first.filled, third.filled]).toEqual([true, true])
    const [narrow, shifted] = [result.alone, result.songSingle.after].map((state) => state.blocks[20])
    expect(narrow.width).toBeLessThan(16); expect(shifted.start).toBeGreaterThan(narrow.start); expect(shifted.end).toBeGreaterThan(narrow.end)
    expect(result.blockTips).toEqual({ hovered: '가사 줄 2', pressed: null, dragged: null })
    expect(result.focusRing.visible).toBe(true); expect(result.focusRing.selected).toBeGreaterThan(0); expect(result.focusRing.focused).toBeGreaterThan(result.focusRing.selected)
    expect(grouped(result.focusEscape.before).filter(Boolean).length).toBeGreaterThan(1)
    expect(result.focusEscape.tooltip).not.toBeNull(); expect(result.focusEscape.after.focused).toContain('번째 블록')
    expect(grouped(result.focusEscape.after)).toEqual([false, false, false, false])
    const lengths = (state: State) => new Set(state.blocks.map((block) => Math.round((block.end - block.start) * 10) / 10))
    const before = result.all.after.blocks
    expect(before.length).toBe(55); expect(before.every((block) => block.grouped)).toBe(true)
    const [whole, zoomed] = result.noteBars
    for (const { bar, syllable } of [whole, zoomed]) for (const side of [0, 1]) expect(Math.abs(bar[side] - syllable[side])).toBeLessThanOrEqual(1)
    expect(zoomed.bar[1] - zoomed.bar[0]).toBeGreaterThan((whole.bar[1] - whole.bar[0]) * 1.2)
    const { away, over, clicked, left, typed, tabbed } = result.syllableTools
    expect([away, over, clicked, left, typed, tabbed].every((tools) => tools.shown && tools.floating)).toBe(true)
    const covered = result.coveredTools
    expect(covered.place).toBe('toolbar')
    expect([covered.away, covered.over].map((tools) => [tools.shown, tools.floating])).toEqual([[false, false], [true, false]])
    const [even, zoomTools] = result.shortTools
    expect([even.floating, zoomTools.floating]).toEqual([true, false])
    expect(even.bottom).toBeGreaterThan(zoomTools.top)
    expect(even.right).toBeLessThanOrEqual(zoomTools.left)
    expect(clicked.syllable).toBeCloseTo(over.syllable * 2, 0)
    for (const [step, moved] of [[result.songGroup, 1], [result.songEdge, 2]] as const) {
      expect(step.after.blocks.every((block) => block.grouped)).toBe(true); expect([...lengths(step.after)]).toEqual([3])
      expect(step.after.blocks[0].start - before[0].start).toBeCloseTo(moved * 12 / 1076 * 240, 0)
    }
  } finally { await server.close(); await rm(temporary, { recursive: true, force: true }) }
}, 60000)
