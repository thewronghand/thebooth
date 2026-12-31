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

interface Result {
  during: { block: boolean; toast: number }
  kept: { sameInput: boolean; text: string; block: boolean; missing: boolean }
  reloaded: string[]
  more: { reachable: boolean } | null
  modal: string
  switched: { reachable: boolean }
  afterSwitch: { devices: string[]; lyrics: string | null }
  recoveries: string[]
  oldAfterRestart: string[]
}

async function restart(query: string): Promise<Result> {
  const temporary = await mkdtemp(join(tmpdir(), 'thebooth-engine-ui-'))
  const server = await createServer({ configFile: false, root: process.cwd(), cacheDir: join(temporary, 'vite'), logLevel: 'silent', resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } }, plugins: [react(), tailwindcss()], server: { host: '127.0.0.1', port: 0 } })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string' || typeof electronPath !== 'string') throw new Error('시험 환경을 열 수 없습니다.')
    const { stdout } = await promisify(execFile)(electronPath, [resolve('tests/fixtures/engineRestart.mjs'), `http://127.0.0.1:${address.port}/tests/fixtures/engineRestart.html${query}`], { timeout: 60000, env: { ...process.env, HOME: temporary, UI_TEST_TMP: temporary } })
      .catch((error: { message: string; stderr?: string }) => { throw new Error(`${error.message}\n${error.stderr ?? ''}`) })
    return JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as Result
  } finally {
    await server.close()
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 })
  }
}

it.skipIf(!supported)('그래픽카드 오류로 엔진을 다시 시작해도 고치던 타이밍·실행 취소·가사 입력이 남고, 가사 창 위에서 알림과 전환 버튼이 눌리며, 새 엔진에서 다시 시도할 수 있다', { concurrent: true, timeout: 90000 }, async () => {
  const result = await restart('')
  expect(result.during).toEqual({ block: true, toast: 1 })
  expect(result.kept).toEqual({ sameInput: true, text: '고치던 가사', block: true, missing: false })
  const fresh = 'http://127.0.0.1:41002'
  expect(result.reloaded).toEqual(expect.arrayContaining(['', '/timing', '/notes', '/waveform'].map((part) => `${fresh} GET /songs/test${part}`)))
  expect(result.reloaded).toContain(`${fresh} GET /models`)
  expect(result.reloaded.filter((item) => item.includes('broken'))).toEqual([])
  expect(result.oldAfterRestart).toEqual([])
  expect(result.recoveries).toEqual(['http://127.0.0.1:41001', 'http://127.0.0.1:41001'])
  expect(result.more?.reachable).toBe(true)
  for (const text of ['그래픽카드 오류', '그래픽카드 메모리가 모자라요.', '그래도 안 되면 CPU로 전환해 주세요.', 'NVIDIA GeForce RTX 3060', '12GB', '확인하지 못함']) expect(result.modal).toContain(text)
  expect(result.switched.reachable).toBe(true)
  expect(result.afterSwitch).toEqual({ devices: ['cpu'], lyrics: '고치던 가사' })
})

it.skipIf(!supported)('엔진이 다시 켜지는 동안 연 오류 창은 편집기가 돌아와도 맨 위에 남아 전환할 수 있다', { concurrent: true, timeout: 90000 }, async () => {
  const result = await restart('?early')
  expect(result.kept).toEqual({ sameInput: true, text: '고치던 가사', block: true, missing: false })
  expect(result.modal).toContain('그래픽카드 메모리가 모자라요.')
  expect(result.switched.reachable).toBe(true)
  expect(result.afterSwitch).toEqual({ devices: ['cpu'], lyrics: '고치던 가사' })
})
