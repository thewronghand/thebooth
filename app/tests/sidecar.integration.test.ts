import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { SidecarManager } from '@main/sidecar'
import type { SidecarState } from '@shared/ipc'

type ReadyState = Extract<SidecarState, { status: 'ready' }>

describe('실제 사이드카', () => {
  it('포트와 인증으로 연결하고 재시작한 뒤 프로세스를 종료한다', async () => {
    const temporaryHome = await mkdtemp(resolve(tmpdir(), 'thebooth-app-test-'))
    let onReady: ((state: ReadyState) => void) | undefined
    let onFailure: ((error: Error) => void) | undefined
    let onExited: (() => void) | undefined
    const states: SidecarState[] = []
    const manager = new SidecarManager({
      rendererUrl: 'http://127.0.0.1:5173',
      launch: { command: 'uv', args: ['run', 'thebooth', 'serve', '--port', '0'], cwd: resolve('..'), env: {
        WIN_PD_OVERRIDE_LOCAL_APPDATA: temporaryHome, XDG_DATA_HOME: temporaryHome, XDG_CACHE_HOME: temporaryHome,
        UV_CACHE_DIR: resolve(temporaryHome, 'uv-cache')
      } },
      onState: (state) => {
        states.push(state)
        if (state.status === 'ready') onReady?.(state)
        if (state.status === 'failed') onFailure?.(new Error(state.message))
        if (state.status === 'exited') onExited?.()
      }
    })
    const nextReady = () => new Promise<ReadyState>((resolveReady, reject) => {
      const timeout = setTimeout(() => reject(new Error('준비 시간 초과')), 65_000)
      onReady = (state) => { clearTimeout(timeout); resolveReady(state) }
      onFailure = (error) => { clearTimeout(timeout); reject(error) }
    })
    try {
      const readyPromise = nextReady()
      await manager.restart()
      const ready = await readyPromise
      const firstPid = manager.processId
      expect(firstPid).toBeTypeOf('number')
      expect(ready.token).toMatch(/^[0-9a-f]{64}$/)
      const response = await fetch(`${ready.baseUrl}/health`, { headers: { Authorization: `Bearer ${ready.token}` }, signal: AbortSignal.timeout(3_000) })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ ok: true, version: expect.any(String) })
      const preflight = await fetch(`${ready.baseUrl}/health`, {
        method: 'OPTIONS',
        headers: { Origin: 'http://127.0.0.1:5173', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'Authorization' },
        signal: AbortSignal.timeout(3_000)
      })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5173')
      const unauthorized = await fetch(`${ready.baseUrl}/health`, { signal: AbortSignal.timeout(3_000) })
      expect(unauthorized.status).toBe(401)

      const source = resolve(temporaryHome, 'sample.wav')
      await writeFile(source, Buffer.alloc(32))
      const headers = { Authorization: `Bearer ${ready.token}`, 'Content-Type': 'application/json' }
      const created = await fetch(`${ready.baseUrl}/songs`, { method: 'POST', headers, body: JSON.stringify({ source_path: source }) })
      expect(created.status).toBe(201)
      const song = await created.json() as { id: string; title: string }
      expect(song.id).toMatch(/^[0-9]{8}-[0-9a-f]{6}$/)
      const listing = await fetch(`${ready.baseUrl}/songs`, { headers })
      expect(await listing.json()).toEqual([expect.objectContaining({ id: song.id, title: 'sample', unreadable: false })])
      const detail = await fetch(`${ready.baseUrl}/songs/${song.id}`, { headers })
      expect(await detail.json()).toMatchObject({ id: song.id, status: { separation: 'none', notes: 'none', alignment: 'none' } })
      const deleted = await fetch(`${ready.baseUrl}/songs/${song.id}`, { method: 'DELETE', headers })
      expect(await deleted.json()).toMatchObject({ deleted_path: expect.stringContaining(song.id) })
      expect(await (await fetch(`${ready.baseUrl}/songs`, { headers })).json()).toEqual([])

      const restartedPromise = nextReady()
      const beforeRestart = states.length
      await manager.restart()
      expect(states[beforeRestart].status).toBe('starting')
      const restarted = await restartedPromise
      expect(restarted.token).not.toBe(ready.token)
      const secondPid = manager.processId
      expect(secondPid).toBeDefined()
      const exitedPromise = new Promise<void>((resolveExited, reject) => {
        const timeout = setTimeout(() => reject(new Error('종료 상태 대기 시간 초과')), 10_000)
        onExited = () => { clearTimeout(timeout); resolveExited() }
      })
      process.kill(secondPid!, 'SIGKILL')
      await exitedPromise
      await manager.stop()
      expect(manager.processId).toBeUndefined()
      for (const pid of [firstPid, secondPid]) {
        expect(pid).toBeDefined()
        expect(() => process.kill(pid!, 0)).toThrow()
        if (process.platform === 'darwin') {
          await vi.waitFor(() => {
            try {
              process.kill(-pid!, 0)
              throw new Error('프로세스 그룹이 남았습니다.')
            } catch (error) {
              expect((error as NodeJS.ErrnoException).code).toBe('ESRCH')
            }
          }, { timeout: 3_000, interval: 50 })
        }
      }
    } finally {
      await manager.stop()
      await rm(temporaryHome, { recursive: true, force: true })
    }
  })
})
