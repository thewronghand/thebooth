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
import type { PhoneResultLayout } from './fixtures/phoneResultDom'

const electronPath: unknown = createRequire(import.meta.url)('electron')
const supported = ['darwin', 'win32'].includes(process.platform) && typeof electronPath === 'string' && existsSync(electronPath)

it.skipIf(!supported)('폰을 눕힌 결과 화면에서 어느 테마든 시간과 목소리 크기가 겹치지 않고, 좁으면 두 줄로 나누며, 낮은 화면에서도 점수나 점수를 내지 않은 이유를 끝까지 볼 수 있다', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'thebooth-phone-result-'))
  const server = await createServer({ configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent', resolve: { alias: { './useSongResult': resolve('tests/fixtures/phoneResultScore.ts'), '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } }, plugins: [react(), tailwindcss()], server: { host: '127.0.0.1', port: 0 } })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string' || typeof electronPath !== 'string') throw new Error('시험 환경을 열 수 없습니다.')
    const { stdout } = await promisify(execFile)(electronPath, [resolve('tests/fixtures/phoneResultDom.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/phoneResultDom.html`], { timeout: 40000, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary } })
    const sizes = JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as Record<string, PhoneResultLayout[]>
    expect(Object.keys(sizes)).toHaveLength(8)
    for (const [size, themes] of Object.entries(sizes)) for (const { theme, count, overlaps, outside, hiddenTop, hiddenBottom } of themes) {
      expect({ size, theme, count, overlaps, outside }).toEqual({ size, theme, count: 7, overlaps: [], outside: [] })
      expect(Math.max(hiddenTop, hiddenBottom), `${size} ${theme}`).toBeLessThanOrEqual(0.5)
    }
    expect(new Set(sizes['568x320'].map(({ lines }) => lines))).toEqual(new Set([2]))
    expect(sizes['740x360'].find(({ theme }) => theme === 'default')?.lines).toBe(1)
  } finally { await server.close(); await rm(temporary, { recursive: true, force: true }) }
}, 60000)
