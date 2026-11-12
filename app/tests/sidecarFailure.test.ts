import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SidecarManager } from '@main/sidecar'

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn: spawnMock }))

class FakeChild extends EventEmitter {
  stdin = new PassThrough()
  stdout = new PassThrough()
  stderr = new PassThrough()
  constructor(public readonly pid: number) { super() }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  spawnMock.mockReset()
})

describe.skipIf(!['darwin', 'win32'].includes(process.platform))('사이드카 종료 실패', () => {
  it('강제 종료에 실패하면 실패 상태를 남기고 다음 재시작을 허용한다', async () => {
    const first = new FakeChild(70101)
    const second = new FakeChild(70102)
    let launches = 0
    spawnMock.mockImplementation((command: string) => {
      if (command === 'taskkill') {
        const killer = new EventEmitter()
        process.nextTick(() => killer.emit('close', 1))
        return killer
      }
      launches += 1
      return launches === 1 ? first : second
    })
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('종료 실패'), { code: 'EPERM' })
    })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('연결 실패')))
    const manager = new SidecarManager({ cwd: '.', rendererUrl: 'http://127.0.0.1:5173', shutdownTimeoutMs: 1 })

    await manager.restart()
    first.stdout.write('{"event":"ready","port":12345}\n')
    expect(manager.getState().status).toBe('ready')
    const restarting = manager.restart()
    await Promise.resolve()
    expect(manager.getState().status).toBe('starting')
    await expect(restarting).rejects.toThrow()
    expect(manager.getState()).toMatchObject({ status: 'failed', message: '처리 엔진을 종료하지 못했습니다.' })
    expect(manager.processId).toBeUndefined()
    if (process.platform === 'darwin') expect(kill).toHaveBeenCalled()
    else expect(spawnMock).toHaveBeenCalledWith('taskkill', expect.any(Array), expect.any(Object))

    await manager.restart()
    expect(manager.processId).toBe(second.pid)
    second.stdout.write('{"event":"ready","port":12346}\n')
    expect(manager.getState().status).toBe('ready')
    first.emit('close', null, 'SIGKILL')
    second.emit('close', 0, null)
    first.stdout.end(); first.stderr.end(); first.stdin.end()
    second.stdout.end(); second.stderr.end(); second.stdin.end()
    await manager.stop()
  })
})
