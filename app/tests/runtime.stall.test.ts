import { EventEmitter } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { killTree } from '@main/processTree'
import { RuntimeManager } from '@main/runtime'
import type { RuntimeState } from '@shared/ipc'
import { cancelAndRetryRuntime } from '@/features/prepare/runtimeDisplay'

const volumeSignal = vi.hoisted(() => ({ progressed: false, diagnostic: false }))
vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>()
  const { promisify } = await import('node:util')
  const execFile = Object.assign(() => {}, {
    [promisify.custom]: async () => ({ stdout: 'uv 0.13.7\n', stderr: '' })
  })
  return { ...original, execFile, spawn: vi.fn() }
})
vi.mock('@main/processTree', () => ({ killTree: vi.fn() }))
vi.mock('@main/runtimeProgress', async (importOriginal) => {
  const original = await importOriginal<typeof import('@main/runtimeProgress')>()
  return { ...original, RuntimeVolumeActivity: class {
    constructor(_paths: unknown, private readonly onDiagnostic: (message: string) => void) {}
    async sample() {
      if (volumeSignal.diagnostic) {
        volumeSignal.diagnostic = false
        this.onDiagnostic('디스크 확인 실패')
      }
      const progressed = volumeSignal.progressed
      volumeSignal.progressed = false
      return progressed
    }
    close() {}
  } }
})

class FakeUv extends EventEmitter {
  pid = 1234
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  stdin = new PassThrough()
  stdout = new PassThrough()
  stderr = new PassThrough()
}

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  volumeSignal.progressed = false
  volumeSignal.diagnostic = false
})

describe('실행 환경 설치 정지 감지', () => {
  it('설치 중 3분간 아무 진행 신호가 없으면 정지 상태를 알린다', async () => {
    const temporary = await mkdtemp(join(tmpdir(), 'thebooth-runtime-stall-'))
    const resources = join(temporary, 'resources')
    await cp(resolve('tests/fixtures/runtime_project'), join(resources, 'python'), { recursive: true })
    const child = new FakeUv()
    vi.mocked(spawn).mockReturnValue(child as unknown as ChildProcessWithoutNullStreams)
    vi.mocked(killTree).mockImplementation(async () => { child.emit('close', null) })
    let installed: () => void = () => {}
    const installing = new Promise<void>((resolveInstalling) => { installed = resolveInstalling })
    const states: RuntimeState[] = []
    const manager = new RuntimeManager({
      platform: process.platform, data: join(temporary, 'data'), cache: join(temporary, 'cache'), resources,
      uvPath: 'fake-uv', env: { HOME: temporary },
      onState: (state) => {
        states.push(state)
        if (state.status === 'syncing' && state.stage === 'installing') installed()
      }
    })
    vi.useFakeTimers()
    const operation = manager.start()
    try {
      await installing
      volumeSignal.diagnostic = true
      await vi.advanceTimersByTimeAsync(179_999)
      expect(manager.getState()).not.toMatchObject({ stalled: true })
      await vi.advanceTimersByTimeAsync(1)
      expect(manager.getState()).toMatchObject({ status: 'syncing', stage: 'installing', stalled: true })
      expect(states.some((state) => state.status === 'syncing' && 'stalled' in state && state.stalled === true)).toBe(true)
      child.stderr.write('진행 출력\n')
      expect(manager.getState()).toMatchObject({ stalled: false, logs: ['디스크 확인 실패', '진행 출력'] })
      await vi.advanceTimersByTimeAsync(179_999)
      expect(manager.getState()).not.toMatchObject({ stalled: true })
      await vi.advanceTimersByTimeAsync(1)
      expect(manager.getState()).toMatchObject({ stalled: true })
      volumeSignal.progressed = true
      await vi.advanceTimersByTimeAsync(10_000)
      expect(manager.getState()).toMatchObject({ stalled: false })
    } finally {
      await manager.cancel()
      await operation
      vi.useRealTimers()
      await rm(temporary, { recursive: true, force: true })
    }
  })

  it('취소가 끝난 다음 새 설치를 시작하고 받은 캐시를 보존한다', async () => {
    const temporary = await mkdtemp(join(tmpdir(), 'thebooth-runtime-retry-'))
    const resources = join(temporary, 'resources')
    await cp(resolve('tests/fixtures/runtime_project'), join(resources, 'python'), { recursive: true })
    const first = new FakeUv()
    const second = new FakeUv()
    vi.mocked(spawn)
      .mockReturnValueOnce(first as unknown as ChildProcessWithoutNullStreams)
      .mockReturnValueOnce(second as unknown as ChildProcessWithoutNullStreams)
    vi.mocked(killTree).mockImplementation(async () => { first.emit('close', null) })
    let firstStarted: () => void = () => {}
    let secondStarted: () => void = () => {}
    const firstInstalling = new Promise<void>((resolveInstalling) => { firstStarted = resolveInstalling })
    const secondInstalling = new Promise<void>((resolveInstalling) => { secondStarted = resolveInstalling })
    let attempts = 0
    const states: RuntimeState[] = []
    const manager = new RuntimeManager({
      platform: process.platform, data: join(temporary, 'data'), cache: join(temporary, 'cache'), resources,
      uvPath: 'fake-uv', env: { HOME: temporary },
      onState: (state) => {
        states.push(state)
        if (state.status === 'syncing' && state.stage === 'installing') {
          attempts += 1
          if (attempts === 1) firstStarted()
          else secondStarted()
        }
      }
    })
    vi.useFakeTimers()
    const firstOperation = manager.start()
    try {
      await firstInstalling
      const cacheFile = join(manager.paths.cache, 'cached-wheel')
      await writeFile(cacheFile, 'keep')
      const onRetryStarted = vi.fn()
      const retried = cancelAndRetryRuntime({ cancelRuntime: () => manager.cancel(), retryRuntime: () => manager.start() }, onRetryStarted)
      await secondInstalling
      expect(await readFile(cacheFile, 'utf8')).toBe('keep')
      expect(states.findIndex((state) => state.status === 'cancelled')).toBeGreaterThan(-1)
      expect(vi.mocked(killTree)).toHaveBeenCalledOnce()
      expect(onRetryStarted).toHaveBeenCalledOnce()
      await mkdir(dirname(manager.paths.executable), { recursive: true })
      await writeFile(manager.paths.executable, 'installed')
      second.emit('close', 0)
      await retried
      await firstOperation
      expect(manager.getState().status).toBe('ready')
      const stateCount = states.length
      await vi.advanceTimersByTimeAsync(600_000)
      expect(states).toHaveLength(stateCount)
    } finally {
      second.emit('close', null)
      await manager.cancel()
      await firstOperation
      vi.useRealTimers()
      await rm(temporary, { recursive: true, force: true })
    }
  })

  it('환경 설정에서 고른 실행 환경은 구성 전에 기록하고 한 번만 쓴다', async () => {
    const temporary = await mkdtemp(join(tmpdir(), 'thebooth-runtime-choice-'))
    const resources = join(temporary, 'resources')
    await cp(resolve('tests/fixtures/runtime_project'), join(resources, 'python'), { recursive: true })
    const child = new FakeUv()
    vi.mocked(spawn).mockReturnValue(child as unknown as ChildProcessWithoutNullStreams)
    vi.mocked(killTree).mockImplementation(async () => { child.emit('close', null) })
    let installed: () => void = () => {}
    const installing = new Promise<void>((resolveInstalling) => { installed = resolveInstalling })
    const manager = new RuntimeManager({
      platform: process.platform, data: join(temporary, 'data'), cache: join(temporary, 'cache'), resources,
      uvPath: 'fake-uv', env: { HOME: temporary },
      onState: (state) => { if (state.status === 'syncing' && state.stage === 'installing') installed() }
    })
    const choice = join(manager.paths.root, 'variant-choice.json')
    manager.chooseVariant('default')
    manager.chooseVariant('cpu')
    const operation = manager.start(true)
    try {
      await installing
      expect(JSON.parse(await readFile(choice, 'utf8'))).toEqual({ format: 1, variant: 'cpu' })
      // macOS 기본(default)은 고를 것이 없어 기록을 지우거나 바꾸지 않는다
      manager.chooseVariant('default')
      expect(JSON.parse(await readFile(choice, 'utf8'))).toEqual({ format: 1, variant: 'cpu' })
    } finally {
      await manager.cancel()
      await operation
      await rm(temporary, { recursive: true, force: true })
    }
  })
})
