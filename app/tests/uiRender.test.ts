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
      const { stdout, stderr } = await runFile(electronPath, [resolve('tests/fixtures/uiRender.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/uiRender.html`], {
        timeout: 40_000, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary }
      }).catch((error: { message: string; stderr?: string }) => { throw new Error(`${error.message}\n${error.stderr ?? ''}`) })
      const payload: unknown = JSON.parse(stdout.trim().split('\n').at(-1) ?? '')
      if (typeof payload === 'object' && payload !== null && 'error' in payload) throw new Error(`${String(payload.error)}\n${stderr}`)
      expect(payload).not.toHaveProperty('error')
      expect(payload).toHaveProperty('result')
      if (typeof payload !== 'object' || payload === null || !('result' in payload)) throw new Error('테스트 결과가 없습니다.')
      const result = payload.result as {
        initial: Snapshot; dateAsc: Snapshot; dateDesc: Snapshot; titleAsc: Snapshot; titleDesc: Snapshot; titleAscAgain: Snapshot; dateAscAgain: Snapshot
        hasTabs: boolean; modalTitle: boolean; editorExists: boolean
        suspendedEditor: { sameEditor: boolean; value: string; lyricsReads: number }; resumedEditor: { sameEditor: boolean; value: string; lyricsReads: number }
        hiddenEditor: { sameEditor: boolean; value: string }; returnedEditor: { sameEditor: boolean; value: string; lyricsReads: number }
        pendingStep: { status: string; text: string; ariaLabel: string | null }; skippedStep: { status: string; text: string; ariaLabel: string | null }
        titles: { classes: string[]; flex: string; sameLine: boolean; fillDifference: number; inputWidth: number }[]
        sliders: { classes: string[]; width: string; inlineWidth: string }[]; gender: { classes: string[]; width: string }
        links: { classes: string[]; color: string; parentColor: string; fontWeight: string; fontSize: string }[]
        actions: { listPrepare: number; detailPrepare: number; exportPrepare: number; rubyConfirmed: boolean }
        listAttempts: number; detailAttempts: number; animationDuration: string; amberColor: string
        numericValues: string[]; exported: { box_opacity: number; guide_level_db: number }
      }
      const checkSort = (snapshot: Snapshot, rows: string[], label: string, sort: string) => {
        expect(snapshot.rows).toEqual(rows)
        expect(snapshot.headers.filter((header) => header.sort !== null)).toEqual([{ label, sort }])
      }
      checkSort(result.initial, ['가 2', '가 10', '다', '나', '라'], '추가한 날짜', 'descending')
      checkSort(result.dateAsc, ['나', '다', '가 10', '가 2', '라'], '추가한 날짜', 'ascending')
      checkSort(result.dateDesc, ['가 2', '가 10', '다', '나', '라'], '추가한 날짜', 'descending')
      checkSort(result.titleAsc, ['가 2', '가 10', '나', '다', '라'], '제목', 'ascending')
      checkSort(result.titleDesc, ['라', '다', '나', '가 10', '가 2'], '제목', 'descending')
      checkSort(result.titleAscAgain, ['가 2', '가 10', '나', '다', '라'], '제목', 'ascending')
      checkSort(result.dateAscAgain, ['나', '다', '가 10', '가 2', '라'], '추가한 날짜', 'ascending')
      expect(result.hasTabs).toBe(false)
      expect(result.modalTitle).toBe(true)
      expect(result.editorExists).toBe(false)
      expect(result.suspendedEditor).toEqual({ sameEditor: true, value: '수정 중인 가사', lyricsReads: 1 })
      expect(result.resumedEditor).toEqual({ sameEditor: true, value: '수정 중인 가사', lyricsReads: 1 })
      expect(result.hiddenEditor).toEqual({ sameEditor: true, value: '수정 중인 가사' })
      expect(result.returnedEditor).toEqual({ sameEditor: true, value: '수정 중인 가사', lyricsReads: 1 })
      expect(result.pendingStep).toMatchObject({ status: 'skipped-pending', ariaLabel: null })
      expect(result.pendingStep.text).toContain('루비 확인건너뜀 예정')
      expect(result.skippedStep).toMatchObject({ status: 'skipped', ariaLabel: null })
      expect(result.skippedStep.text).toContain('루비 확인건너뜀')
      for (const title of result.titles) {
        expect(title.classes).toEqual(expect.arrayContaining(['w-full', 'min-w-0', 'flex-1']))
        expect(title.flex).toBe('1 1 0%')
        expect(title.sameLine).toBe(true)
        expect(title.fillDifference).toBeLessThan(1)
        expect(title.inputWidth).toBeGreaterThan(0)
      }
      for (const slider of result.sliders) {
        expect(slider.classes).toEqual(expect.arrayContaining(['ui-slider', 'w-32']))
        expect(slider.width).toBe('128px')
        expect(slider.inlineWidth).toBe('')
      }
      expect(result.gender.classes).toEqual(expect.arrayContaining(['min-w-0', 'w-40']))
      expect(result.gender.classes).not.toContain('w-full')
      expect(result.gender.width).toBe('160px')
      expect(result.links).toHaveLength(6)
      for (const link of result.links) {
        expect(link.classes).toContain('focus-visible:ring-primary-fg')
        expect(link.classes).not.toContain('text-primary-fg')
      }
      for (const link of result.links.slice(0, 5)) {
        expect(link.classes).toContain('text-inherit')
        expect(link.color).toBe(link.parentColor)
      }
      expect(result.links[0].classes).toContain('font-semibold')
      expect(result.links[3].classes).toContain('font-semibold')
      expect(result.links[5].classes).toEqual(expect.arrayContaining(['text-sm', 'font-medium', 'text-amber-800']))
      expect(result.links[5]).toMatchObject({ color: result.amberColor, fontWeight: '500', fontSize: '14px' })
      expect(result.actions).toEqual({ listPrepare: 1, detailPrepare: 1, exportPrepare: 1, rubyConfirmed: true })
      expect(result.listAttempts).toBe(2)
      expect(result.detailAttempts).toBe(3)
      expect(result.animationDuration).toBe('1.4s')
      expect(result.numericValues).toEqual(['75', '-12.5'])
      expect(result.exported).toMatchObject({ box_opacity: 75, guide_level_db: -12.5 })
      expect(payload).toHaveProperty('reducedMotion.animationName', 'none')
      expect(payload).toHaveProperty('reducedMotion.backgroundImage', expect.stringContaining('repeating-linear-gradient'))
    } finally {
      await server.close()
      await rm(temporary, { recursive: true, force: true })
    }
  })
})

interface Snapshot {
  rows: string[]
  headers: { label: string; sort: string | null }[]
}
