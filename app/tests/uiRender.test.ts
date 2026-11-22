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
import { describe, expect, it } from 'vitest'

const runFile = promisify(execFile)
// 실제 Electron 창을 띄우므로 그래픽 환경이 있는 macOS·Windows에서 Electron 실행 파일이 받아져 있을 때만 돌린다
const electronPath: unknown = createRequire(import.meta.url)('electron')
const supported = ['darwin', 'win32'].includes(process.platform) && typeof electronPath === 'string' && existsSync(electronPath)

describe.skipIf(!supported)('실제 화면의 정렬과 텍스트 버튼', () => {
  it('곡 목록을 클릭해 정렬하고 링크의 색과 동작을 유지한다', async () => {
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
      const { stdout, stderr } = await runFile(electronPath, [resolve('tests/fixtures/uiRender.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/uiRender.html`, String(width)], {
        timeout: 40_000, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary }
      }).catch((error: { message: string; stderr?: string }) => { throw new Error(`${error.message}\n${error.stderr ?? ''}`) })
      const payload: unknown = JSON.parse(stdout.trim().split('\n').at(-1) ?? '')
      if (typeof payload === 'object' && payload !== null && 'error' in payload) throw new Error(`${String(payload.error)}\n${stderr}`)
      expect(payload).not.toHaveProperty('error')
      expect(payload).toHaveProperty('result')
      if (typeof payload !== 'object' || payload === null || !('result' in payload)) throw new Error('테스트 결과가 없습니다.')
      const result = payload.result as { initial: string[]; titleAsc: string[]; titleDesc: string[]; overflow: number; iconOverflow: number; modalCenterError: number; labels: string[]; titles: (string | null)[]; openedAfterEnter: string[]; openedAfterExport: string[]; openedAfterDelete: string[]; opened: string[]; deleted: string[]; modalTitle: boolean; afterEscape: boolean; afterBackdrop: boolean; back: boolean; keptLyrics: boolean; seenKeys: string[]; escaped: boolean }
      expect(result.initial).toEqual(['가 2', '가 10', '다', '나', '라'])
      expect(result.titleAsc).toEqual(['가 2', '가 10', '나', '다', '라'])
      expect(result.titleDesc).toEqual(['라', '다', '나', '가 10', '가 2'])
      expect(result.overflow).toBeLessThanOrEqual(1)
      expect(result.iconOverflow).toBeLessThanOrEqual(1)
      expect(result.modalCenterError).toBeLessThanOrEqual(1)
      expect(result.labels).toEqual(['‘가 2’ 내보내기', '‘가 2’ 삭제'])
      expect(result.titles).toEqual([null, null])
      expect(result.openedAfterEnter).toEqual([])
      expect(result.openedAfterExport).toEqual([])
      expect(result.openedAfterDelete).toEqual([])
      expect(result.opened).toEqual(['later'])
      expect(result.deleted).toEqual([])
      expect(result.modalTitle).toBe(true)
      expect(result.afterEscape).toBe(true)
      expect(result.afterBackdrop).toBe(true)
      expect(result.back).toBe(true)
      expect(result.keptLyrics).toBe(true)
      expect(result.seenKeys).toEqual(['Tab', 'Escape'])
      expect(result.escaped).toBe(true)
      expect(payload).toHaveProperty('reducedMotion.animationName', 'none')
      expect(payload).toHaveProperty('reducedMotion.backgroundImage', expect.stringContaining('repeating-linear-gradient'))
      }
    } finally {
      await server.close()
      await rm(temporary, { recursive: true, force: true })
    }
  })
})
