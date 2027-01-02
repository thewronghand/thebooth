import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Socket } from 'node:net'
import { promisify } from 'node:util'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createServer } from 'vite'
import { describe, expect, it } from 'vitest'

const runFile = promisify(execFile)
const electronPath: unknown = createRequire(import.meta.url)('electron')
const electronWindowAvailable = ['darwin', 'win32'].includes(process.platform) && typeof electronPath === 'string' && existsSync(electronPath)

describe.skipIf(!electronWindowAvailable)('실제 화면의 정렬과 텍스트 버튼', () => {
  it('시작 화면 최근 목록을 그리고 없는 파일은 흐리게 보이며 목록에서 뺄 수 있다', async () => {
    const temporary = await mkdtemp(join(tmpdir(), 'thebooth-ui-test-'))
    const server = await createServer({
      configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent',
      resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } },
      plugins: [react(), tailwindcss(), {
        name: 'test-models',
        configureServer(vite) {
          vite.middlewares.use('/models', (_request, response) => {
            response.setHeader('Content-Type', 'application/json')
            response.end(JSON.stringify([{ id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', license: '', size: 1, installed: true, supported: true }]))
          })
          vite.middlewares.use('/jobs', (request, response) => {
            const match = /^\/([^/?]+)\/events/.exec(request.url ?? '')
            if (!match) { response.statusCode = 404; response.end(); return }
            const id = decodeURIComponent(match[1])
            response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
            response.write(`event: status\nid: 1\ndata: ${JSON.stringify({ id, kind: 'pull', created_at: '2026-01-01T00:00:00Z', status: 'running', stage: 'download', progress: 0.5, message: null, result: null, error: null, cancel_requested: false, partial: null })}\n\n`)
          })
          const broken = new Set<string>()
          const held = new Map<string, Set<Socket>>()
          vite.middlewares.use('/taste-break', (request, response) => {
            const run = new URL(request.url ?? '', 'http://x').searchParams.get('run') ?? ''
            broken.add(run)
            for (const socket of held.get(run) ?? []) socket.destroy()
            response.statusCode = 204; response.end()
          })
          vite.middlewares.use('/taste-audio.wav', (request, response) => {
            const run = new URL(request.url ?? '', 'http://x').searchParams.get('run') ?? ''
            if (broken.has(run)) { response.statusCode = 500; response.end(); return }
            const rate = 48_000
            const data = rate * 2 * 60
            const head = Buffer.alloc(44)
            head.write('RIFF', 0); head.writeUInt32LE(36 + data, 4); head.write('WAVE', 8); head.write('fmt ', 12)
            head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34)
            head.write('data', 36); head.writeUInt32LE(data, 40)
            const total = 44 + data
            const start = Number(/bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0)
            response.writeHead(request.headers.range ? 206 : 200, { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': String(total - start), ...(request.headers.range ? { 'Content-Range': `bytes ${start}-${total - 1}/${total}` } : {}) })
            const chunk = Buffer.alloc(Math.min(rate * 2 * 3, total - start))
            if (start < head.length) head.copy(chunk, 0, start)
            response.write(chunk)
            const sockets = held.get(run) ?? new Set<Socket>()
            held.set(run, sockets)
            sockets.add(request.socket)
            request.socket.once('close', () => sockets.delete(request.socket))
          })
        }
      }],
      server: { host: '127.0.0.1', port: 0 }
    })
    try {
      await server.listen()
      const address = server.httpServer?.address()
      if (!address || typeof address === 'string') throw new Error('테스트 서버 주소가 없습니다.')
      if (typeof electronPath !== 'string') throw new Error('Electron 실행 파일이 없습니다.')
      for (const width of [720, 1000, 1100]) {
      // 외부 제약: Windows의 Electron 45는 URL 모양 인자 뒤에 인자가 더 오면 앱 코드를 돌리기 전에 code -1로 끝난다.
      const { stdout, stderr } = await runFile(electronPath, [resolve('tests/fixtures/uiRender.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/uiRender.html`], {
        timeout: 40_000, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary, UI_TEST_WIDTH: String(width) }
      }).catch((error: { message: string; stderr?: string }) => { throw new Error(`${error.message}\n${error.stderr ?? ''}`) })
      const payload: unknown = JSON.parse(stdout.trim().split('\n').at(-1) ?? '')
      if (typeof payload === 'object' && payload !== null && 'error' in payload) throw new Error(`${String(payload.error)}\n${stderr}`)
      expect(payload).not.toHaveProperty('error')
      expect(payload).toHaveProperty('result')
      expect(payload).toHaveProperty('width', width)
      if (typeof payload !== 'object' || payload === null || !('result' in payload)) throw new Error('테스트 결과가 없습니다.')
      const result = payload.result as { typedDuringSound: object[]; rowFill: Array<{ row: number[]; button: number[]; titleWidth: number; folderClipped: boolean; dateRight: number }>; guideLevels: { negative: string[][]; outside: string[][]; cleared: string[]; restored: string[]; stepped: string[][] }; committedNumbers: { steps: Array<[string, number]>; saved: string[] }; howToControl: { width: number; height: number }; opacity: string[]; removeOpacity: string[]; overflow: number; openedMissing: string[]; opened: string[]; removed: string[]; modalCenterError: number; dropdownEscape: boolean; afterEscape: boolean; afterBackdrop: boolean; footerClose: boolean; keptLyrics: boolean; typingLayout: Array<{ section: number; preview: number; blocks: number; empty: boolean }>; seenKeys: string[]; escaped: boolean; footerBorder: { color: string; expected: string }; stepper: boolean; tasteBarError: { left: number; width: number; above: boolean }; emptyStatus: { height: number; margin: string; live: boolean }; install: { title: string | null; shortcut: string | null; width: number; pulled: string[]; listOpen: boolean; selected: string | null }; floatingLabel: { text: string | null; clip: number; above: number; height: number }; tasteBreak: { events: Array<{ name: string; paused: boolean; error: number | null }>; warned: boolean }; strictJobs: { opened: Record<string, number>; live: Array<Record<string, number>>; statuses: string[] } }
      for (const fill of result.rowFill) {
        for (const gap of [...fill.row, ...fill.button]) expect(Math.abs(gap)).toBeLessThanOrEqual(0.5)
        expect(fill.titleWidth).toBeGreaterThan(40)
        expect(fill.dateRight).toBe(56)
      }
      expect(result.rowFill[0].folderClipped).toBe(true)
      expect(result.guideLevels.negative).toEqual([['-', '-6'], ['-0', '0'], ['-0.', '0'], ['-0.5', '-0.5'], ['-12.5', '-12.5']])
      expect(result.guideLevels.outside).toEqual(Array.from({ length: 6 }, () => ['-12.5', '-12.5']))
      expect(result.guideLevels.cleared).toEqual(['', '-12.5'])
      expect(result.guideLevels.restored).toEqual(['-12.5', '-12.5'])
      expect(result.committedNumbers.steps).toEqual([['5.5', 0], ['5.5', 1], ['1', 1], ['5.5', 1], ['61', 1], ['61', 2]])
      expect(result.committedNumbers.saved).toEqual(['초 5.5', '불투명도 61'])
      expect(result.guideLevels.stepped).toEqual([['-12', '-12'], ['-12.5', '-12.5'], ['-7.5', '-7.5'], ['-2.5', '-2.5'], ['2.5', '2.5'], ['6', '6']])
      // 외부 제약: WCAG 2.5.8은 조작 대상 최소 24×24px를 요구한다.
      expect(Math.min(result.howToControl.width, result.howToControl.height)).toBeGreaterThanOrEqual(24)
      expect(result.opacity).toEqual(['1', '0.5'])
      expect(result.removeOpacity).toEqual(['1', '1'])
      expect(result.overflow).toBeLessThanOrEqual(1)
      expect(result.openedMissing).toEqual([])
      expect(result.opened).toEqual(['/Users/me/노래/아주 긴 이름의 프로젝트 폴더/그 아래 폴더/가 2.booth'])
      expect(result.removed).toEqual(['/Users/me/옛 폴더/없는 곡.booth'])
      expect(result.modalCenterError).toBeLessThanOrEqual(1)
      expect(result.dropdownEscape).toBe(true)
      expect(result.afterEscape).toBe(true)
      expect(result.afterBackdrop).toBe(true)
      expect(result.footerClose).toBe(true)
      expect(result.keptLyrics).toBe(true)
      const typed = { same: true, value: '치는 중인 가사', caret: [2, 4], focused: true }
      expect(result.typedDuringSound).toEqual([{ ...typed, line: '보컬 분리 중', percent: '25%' }, { ...typed, line: '음높이 추출 중', percent: null }, { ...typed, line: '곡 처리 완료', percent: null }])
      expect(result.typingLayout.map((layout) => [layout.blocks, layout.empty])).toEqual([[40, false], [40, false], [41, false], [41, false], [0, true]])
      expect(new Set(result.typingLayout.map((layout) => layout.section)).size).toBe(1)
      expect(new Set(result.typingLayout.map((layout) => layout.preview)).size).toBe(1)
      expect(result.seenKeys).toEqual(['Tab', 'Escape'])
      expect(result.escaped).toBe(true)
      expect(result.footerBorder.color).toBe(result.footerBorder.expected)
      expect(result.stepper).toBe(false)
      expect(result.emptyStatus).toEqual({ height: 0, margin: '0px', live: true })
      expect(result.install).toMatchObject({ title: '설치', shortcut: 'Shift+Enter', pulled: ['melband-roformer'], listOpen: true })
      expect(result.install.width).toBeGreaterThan(0)
      expect(result.install.selected).toContain('htdemucs')
      expect(result.floatingLabel.text).toBe('언어')
      expect(result.floatingLabel.clip).toBeLessThanOrEqual(0)
      expect(result.floatingLabel.above).toBeGreaterThan(0)
      expect(result.tasteBarError.left).toBeLessThanOrEqual(1)
      expect(result.tasteBarError.width).toBeLessThanOrEqual(1)
      expect(result.tasteBarError.above).toBe(true)
      const afterPlaying = result.tasteBreak.events.slice(result.tasteBreak.events.findIndex((event) => event.name === 'playing'))
      expect(afterPlaying[0]?.name).toBe('playing')
      const failure = afterPlaying.find((event) => event.name === 'error')
      expect(failure).toMatchObject({ paused: false, error: 2 })
      expect(afterPlaying.slice(0, afterPlaying.indexOf(failure!)).map((event) => event.name)).not.toContain('pause')
      expect(result.tasteBreak.warned).toBe(true)
      expect(result.strictJobs.statuses).toEqual(['{"probe-a":"running"}', '{"probe-a":"running","probe-b":"running"}', '{"probe-b":"running"}'])
      expect(result.strictJobs.live).toEqual([{ 'probe-a': 1 }, { 'probe-a': 1, 'probe-b': 1 }, { 'probe-a': 0, 'probe-b': 1 }, { 'probe-a': 0, 'probe-b': 0 }])
      // 외부 제약: React StrictMode는 개발 모드 첫 마운트에서 effect를 마운트→정리→마운트로 두 번 돈다.
      expect(result.strictJobs.opened).toEqual({ 'probe-a': 2, 'probe-b': 1 })
      expect(payload).toHaveProperty('reducedMotion.animationName', 'none')
      expect(payload).toHaveProperty('reducedMotion.backgroundImage', expect.stringContaining('repeating-linear-gradient'))
      }
    } finally {
      await server.close()
      await rm(temporary, { recursive: true, force: true })
    }
  })
})
