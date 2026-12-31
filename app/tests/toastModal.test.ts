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

interface Rect { left: number; right: number; top: number; bottom: number; height: number }
interface Button { name: string; reachable: boolean }
interface State { toast: Rect | null; modal: Rect; frame: Button[]; actions: Button[] }
interface Result { sizes: Record<string, Record<'make' | 'lyrics' | 'short', Record<'before' | 'gpu' | 'after' | 'long', State>>>; asking: Record<'before' | 'shown', State> }

const FRAMES = { make: ['닫기', '다음'], lyrics: ['닫기', '이전', '건너뛰기'], short: ['완료'] }
const blocked = (buttons: Button[]) => buttons.filter((button) => !button.reachable).map((button) => button.name)

it.skipIf(!supported)('토스트가 떠 있어도 창의 버튼과 토스트의 버튼을 모두 누를 수 있다', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'thebooth-toast-ui-'))
  const server = await createServer({ configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent', resolve: { alias: [{ find: /^jassub$/, replacement: resolve('tests/fixtures/jassubMock.ts') }, { find: '@shared', replacement: resolve('src/shared') }, { find: '@', replacement: resolve('src/renderer/src') }] }, plugins: [react(), tailwindcss()], server: { host: '127.0.0.1', port: 0 } })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string' || typeof electronPath !== 'string') throw new Error('시험 환경을 열 수 없습니다.')
    const { stdout } = await promisify(execFile)(electronPath, [resolve('tests/fixtures/toastModal.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/toastModal.html`], { timeout: 110000, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary } })
      .catch((error: { message: string; stderr?: string }) => { throw new Error(`${error.message}\n${error.stderr ?? ''}`) })
    const { sizes, asking } = JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as Result
    expect(Object.keys(sizes)).toEqual(['1280x700', '460x560'])
    for (const [size, views] of Object.entries(sizes)) for (const view of ['make', 'lyrics', 'short'] as const) {
      const { before, gpu, after, long } = views[view]
      expect(before.toast, `${size} ${view}`).toBeNull()
      expect(after, `${size} ${view} 토스트가 사라진 뒤`).toEqual(before)
      for (const [state, action] of [[gpu, '자세히 보기'], [long, '확인']] as const) {
        const name = `${size} ${view} ${action}`
        expect(state.frame.map((button) => button.name), name).toEqual(expect.arrayContaining(FRAMES[view]))
        expect(state.actions.map((button) => button.name), name).toContain(action)
        expect(blocked([...state.frame, ...state.actions]), name).toEqual([])
      }
      if (view === 'short') expect(gpu.modal, `${size} 가리지 않는 창`).toEqual(before.modal)
      else expect(gpu.modal.height, `${size} ${view}`).toBeLessThan(before.modal.height)
    }
    expect(asking.shown.toast).not.toBeNull()
    expect(asking.shown.modal).toEqual(asking.before.modal)
  } finally {
    await server.close()
    await rm(temporary, { recursive: true, force: true })
  }
}, 150000)
