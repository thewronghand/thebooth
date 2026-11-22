import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import react from '@vitejs/plugin-react'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

const electronPath: unknown = createRequire(import.meta.url)('electron')
const supported = ['darwin', 'win32'].includes(process.platform) && typeof electronPath === 'string' && existsSync(electronPath)
it.skipIf(!supported)('실패·정렬 해제·API 교체에서 React 래퍼와 새 캔버스를 유지한다', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'thebooth-monitor-ui-'))
  const server = await createServer({ configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent', resolve: { alias: [{ find: /^jassub$/, replacement: resolve('tests/fixtures/jassubMock.ts') }, { find: '@', replacement: resolve('src/renderer/src') }] }, plugins: [react()], server: { host: '127.0.0.1', port: 0 } })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string' || typeof electronPath !== 'string') throw new Error('시험 환경을 열 수 없습니다.')
    const { stdout } = await promisify(execFile)(electronPath, [resolve('tests/fixtures/monitorCanvasDom.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/monitorCanvasDom.html`], { timeout: 20000, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary } })
    const result = JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as { afterFailure: boolean; replaced: boolean; afterUnmount: boolean; errors: number; created: number; destroyed: number }
    expect(result).toMatchObject({ afterFailure: true, replaced: true, afterUnmount: true, errors: 0, created: 3, destroyed: 3 })
  } finally { await server.close(); await rm(temporary, { recursive: true, force: true }) }
}, 30000)
