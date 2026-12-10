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

interface State { focused: string | null; snapLine: boolean; marquee: boolean; blocks: { start: number; end: number; grouped: boolean; y: number; height: number; filled: boolean }[] }
interface Step { during: State; after: State }

it.skipIf(!supported)('Electron에서 빈 곳을 끌어 블록을 묶어 옮기고, 클립으로 맞닿게 하고, 겹치면 절반 높이로 나눈다', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'thebooth-timeline-ui-'))
  const server = await createServer({ configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent', resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } }, plugins: [react(), tailwindcss()], server: { host: '127.0.0.1', port: 0 } })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string' || typeof electronPath !== 'string') throw new Error('시험 환경을 열 수 없습니다.')
    const { stdout } = await promisify(execFile)(electronPath, [resolve('tests/fixtures/timelineDom.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/timelineDom.html`], { timeout: 40000, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary } })
    const result = JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as { marquee: Step; group: Step; cleared: State; snapped: Step; overlapped: Step }
    const grouped = (state: State) => state.blocks.map((block) => block.grouped)
    expect(result.marquee.during.marquee).toBe(true)
    expect(result.marquee.after.marquee).toBe(false)
    expect(grouped(result.marquee.after)).toEqual([true, true, true, false])
    expect(result.marquee.after.focused).toContain('1번째 블록')
    expect(result.group.after.blocks.map((block) => block.start)).toEqual([1.5, 3, 4.5, 7].map((start) => expect.closeTo(start, 1)))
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
  } finally { await server.close(); await rm(temporary, { recursive: true, force: true }) }
}, 60000)
