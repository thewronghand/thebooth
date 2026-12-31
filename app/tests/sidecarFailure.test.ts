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

it('주입된 실행 명령과 환경 및 패키징 출처를 사용한다', async () => {
  const child = new FakeChild(70100)
  spawnMock.mockReturnValue(child)
  const manager = new SidecarManager({
    launch: { command: '/custom/python', args: ['-m', 'server'], cwd: '/custom', env: { CUSTOM_VALUE: 'yes', THEBOOTH_ALLOWED_ORIGINS: 'null' } },
    rendererUrl: 'app://thebooth/index.html'
  })
  await manager.restart()
  expect(spawnMock).toHaveBeenCalledWith('/custom/python', ['-m', 'server'], expect.objectContaining({
    cwd: '/custom',
    env: expect.objectContaining({ CUSTOM_VALUE: 'yes', PYTHONIOENCODING: 'utf-8', THEBOOTH_ALLOWED_ORIGINS: 'app://thebooth', THEBOOTH_TOKEN: expect.stringMatching(/^[a-f0-9]{64}$/) })
  }))
  child.emit('close', 0, null)
  child.stdout.end(); child.stderr.end(); child.stdin.end()
  await manager.stop()
})

it('띄울 때마다 고른 장치를 다시 읽어 CPU일 때만 THEBOOTH_DEVICE를 준다', async () => {
  vi.stubEnv('THEBOOTH_DEVICE', 'cpu')
  let device: 'auto' | 'cpu' = 'auto'
  const seen: (string | undefined)[] = []
  const manager = new SidecarManager({ launch: { command: 'uv', args: ['run'], cwd: '.' }, rendererUrl: 'app://thebooth/index.html', device: () => device })
  try {
    for (const next of ['auto', 'cpu', 'auto'] as const) {
      device = next
      const child = new FakeChild(70110)
      spawnMock.mockReturnValue(child)
      await manager.restart()
      seen.push((spawnMock.mock.lastCall![2] as { env: NodeJS.ProcessEnv }).env.THEBOOTH_DEVICE)
      child.emit('close', 0, null)
      child.stdout.end(); child.stderr.end(); child.stdin.end()
    }
  } finally { vi.unstubAllEnvs(); await manager.stop() }
  expect(seen).toEqual([undefined, 'cpu', undefined])
})

it('패키징 사이드카에는 제거한 부모 환경변수를 복원하지 않는다', async () => {
  const child = new FakeChild(70103)
  spawnMock.mockReturnValue(child)
  process.env.THEBOOTH_TEST_EXTERNAL = 'must-not-leak'
  try {
    const manager = new SidecarManager({
      launch: { command: '/runtime/thebooth', args: ['serve'], cwd: '/runtime', env: { WIN_PD_OVERRIDE_LOCAL_APPDATA: 'C:\\Local' }, inheritEnv: false },
      rendererUrl: 'app://thebooth/index.html'
    })
    await manager.restart()
    const options = spawnMock.mock.calls[0][2] as { env: NodeJS.ProcessEnv }
    expect(options.env.THEBOOTH_TEST_EXTERNAL).toBeUndefined()
    expect(options.env.WIN_PD_OVERRIDE_LOCAL_APPDATA).toBe('C:\\Local')
    child.emit('close', 0, null)
    child.stdout.end(); child.stderr.end(); child.stdin.end()
    await manager.stop()
  } finally { delete process.env.THEBOOTH_TEST_EXTERNAL }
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
    const manager = new SidecarManager({ launch: { command: 'uv', args: ['run'], cwd: '.' }, rendererUrl: 'http://127.0.0.1:5173', shutdownTimeoutMs: 1 })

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
