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

interface Look { panel: boolean; cancel: boolean; width: number; offCenter: number; gap: number; below: number; text: string }
interface Result { editor: Look; fullScreen: { shown: boolean; taken: number }; practice: Look; modal: { dialog: boolean; panel: boolean }; failed: { withoutVideo: boolean; resume: boolean; text: string }; opens: unknown[]; freed: number }

it.skipIf(!supported)('영상 기다림은 편집기와 연습 화면을 가리지 않게 그 아래에 보이고, 창보다는 뒤에 있으며, 사라지면 자리를 돌려준다', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'thebooth-video-wait-'))
  const server = await createServer({ configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent', resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } }, plugins: [react(), tailwindcss()], server: { host: '127.0.0.1', port: 0 } })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string' || typeof electronPath !== 'string') throw new Error('시험 환경을 열 수 없습니다.')
    const { stdout } = await promisify(execFile)(electronPath, [resolve('tests/fixtures/videoWaitPanel.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/videoWaitPanel.html`], { timeout: 60000, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary } })
      .catch((error: { message: string; stderr?: string }) => { throw new Error(`${error.message}\n${error.stderr ?? ''}`) })
    const { editor, fullScreen, practice, modal, failed, opens, freed } = JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as Result
    for (const look of [editor, practice]) {
      expect(look).toMatchObject({ panel: true, cancel: true })
      expect(look.gap).toBeGreaterThanOrEqual(0)
      expect(look.below).toBeGreaterThanOrEqual(0)
      expect(look.width).toBeLessThanOrEqual(1024)
      expect(look.offCenter).toBeLessThanOrEqual(1)
      expect(look.text).toContain('영상 처리 도구를 받는 중')
      expect(look.text).not.toContain('영상 없이 넣기')
    }
    expect(fullScreen).toEqual({ shown: false, taken: 0 })
    expect(modal).toEqual({ dialog: true, panel: false })
    expect(failed).toMatchObject({ withoutVideo: true, resume: true })
    expect(failed.text).toContain('연결 끊김')
    expect(freed).toBe(0)
    expect(opens).toEqual([{ path: '/tmp/a.booth', defer_video: true }, { path: '/tmp/b.booth', defer_video: true }, { path: '/tmp/b.booth' }])
  } finally {
    await server.close()
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 })
  }
}, 90000)
