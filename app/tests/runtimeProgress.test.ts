import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runtimePaths } from '@main/runtimeConfig'
import { RuntimeStallDetector, RuntimeVolumeActivity } from '@main/runtimeProgress'

const volume = vi.hoisted(() => ({
  available: 1_000_000n,
  devices: new Map<string, bigint>(),
  availableByPath: new Map<string, bigint>(),
  failed: new Set<string>(),
  statFailed: new Set<string>(),
  calls: [] as string[]
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...original,
    stat: async (path: string, options: { bigint: true }) => {
      if (volume.statFailed.has(path)) throw new Error('stat 실패')
      const device = volume.devices.get(path)
      return device === undefined ? original.stat(path, options) : { dev: device }
    },
    statfs: async (path: string) => {
      volume.calls.push(path)
      if (volume.failed.has(path)) throw new Error('statfs 실패')
      return { bsize: 4096n, bavail: volume.availableByPath.get(path) ?? volume.available }
    }
  }
})

afterEach(() => {
  vi.useRealTimers()
  volume.available = 1_000_000n
  volume.devices.clear()
  volume.availableByPath.clear()
  volume.failed.clear()
  volume.statFailed.clear()
  volume.calls.length = 0
})

describe('설치 활동 신호', () => {
  // 큰 wheel 하나가 커지는 동안(파일 이름·개수는 그대로) 볼륨 여유 공간만 줄어드는 상황 —
  // 감지기를 실제 볼륨 측정에 연결해 타이머로 판정한다(statfs는 모의)
  it('볼륨 여유 공간이 줄면 출력이 없어도 진행으로 보고, 멈추면 3분 뒤 정지로 표시한다', async () => {
    const temporary = await mkdtemp(join(tmpdir(), 'thebooth-progress-large-'))
    const paths = runtimePaths(process.platform, join(temporary, 'data'), join(temporary, 'cache'), join(temporary, 'resources'))
    await mkdir(paths.root, { recursive: true })
    await mkdir(paths.cache, { recursive: true })
    const activity = new RuntimeVolumeActivity(paths)
    await activity.sample()
    vi.useFakeTimers()
    const changes: boolean[] = []
    // 측정은 실제 파일시스템(stat)을 거치므로, 가짜 시간을 10초씩 넘기며 매번 측정이 끝나기를 기다린다
    let pending: Promise<boolean> = Promise.resolve(false)
    const detector = new RuntimeStallDetector(() => (pending = activity.sample()), (stalled) => changes.push(stalled))
    const elapse = async (ms: number) => {
      for (let passed = 0; passed < ms; passed += 10_000) {
        await vi.advanceTimersByTimeAsync(10_000)
        await pending
        await vi.advanceTimersByTimeAsync(0)
      }
    }
    try {
      await elapse(170_000)
      volume.available -= 512n
      await elapse(20_000)
      expect(changes).toEqual([])
      await elapse(190_000)
      expect(changes).toEqual([true])
    } finally {
      detector.close()
      activity.close()
      vi.useRealTimers()
      await rm(temporary, { recursive: true, force: true })
    }
  })

  it('같은 볼륨은 한 번만 측정하고 1MiB 미만 감소는 누적한다', async () => {
    const temporary = await mkdtemp(join(tmpdir(), 'thebooth-progress-files-'))
    const paths = runtimePaths(process.platform, join(temporary, 'data'), join(temporary, 'cache'), join(temporary, 'resources'))
    await mkdir(paths.root, { recursive: true })
    await mkdir(paths.cache, { recursive: true })
    const activity = new RuntimeVolumeActivity(paths)
    try {
      expect(await activity.sample()).toBe(false)
      expect(volume.calls).toEqual([paths.cache])
      volume.available -= 128n
      expect(await activity.sample()).toBe(false)
      volume.available -= 128n
      expect(await activity.sample()).toBe(true)
      expect(await activity.sample()).toBe(false)
      volume.available += 1000n
      expect(await activity.sample()).toBe(false)
      volume.available -= 256n
      expect(await activity.sample()).toBe(true)
    } finally { activity.close(); await rm(temporary, { recursive: true, force: true }) }
  })

  it('캐시와 다른 venv·Python 볼륨을 각각 한 번만 측정한다', async () => {
    const paths = runtimePaths(process.platform, '/test/data', '/test/cache', '/test/resources')
    volume.devices.set(paths.cache, 1n)
    volume.devices.set(paths.venv, 2n)
    volume.devices.set(paths.python, 3n)
    volume.availableByPath.set(paths.cache, 1_000_000n)
    volume.availableByPath.set(paths.venv, 2_000_000n)
    volume.availableByPath.set(paths.python, 3_000_000n)
    const activity = new RuntimeVolumeActivity(paths)
    try {
      expect(await activity.sample()).toBe(false)
      expect(volume.calls).toEqual([paths.cache, paths.venv, paths.python])
      volume.availableByPath.set(paths.venv, 2_000_000n - 256n)
      expect(await activity.sample()).toBe(true)
      volume.availableByPath.set(paths.python, 3_000_000n - 256n)
      expect(await activity.sample()).toBe(true)
      expect(await activity.sample()).toBe(false)
      volume.devices.set(paths.python, 2n)
      volume.calls.length = 0
      expect(await activity.sample()).toBe(false)
      expect(volume.calls).toEqual([paths.cache, paths.venv])
    } finally { activity.close() }
  })

  it('장치 번호가 0으로 표시되면 경로별로 측정한다', async () => {
    const paths = runtimePaths(process.platform, '/test/data', '/test/cache', '/test/resources')
    volume.devices.set(paths.cache, 0n)
    volume.devices.set(paths.venv, 0n)
    volume.devices.set(paths.python, 0n)
    volume.availableByPath.set(paths.cache, 1_000_000n)
    volume.availableByPath.set(paths.venv, 2_000_000n)
    volume.availableByPath.set(paths.python, 3_000_000n)
    const activity = new RuntimeVolumeActivity(paths)
    try {
      expect(await activity.sample()).toBe(false)
      expect(volume.calls).toEqual([paths.cache, paths.venv, paths.python])
      volume.availableByPath.set(paths.python, 3_000_000n - 256n)
      expect(await activity.sample()).toBe(true)
    } finally { activity.close() }
  })

  it('한 경로의 장치 확인이 실패해도 다른 볼륨은 관찰한다', async () => {
    const paths = runtimePaths(process.platform, '/test/data', '/test/cache', '/test/resources')
    volume.devices.set(paths.cache, 1n)
    volume.devices.set(paths.venv, 2n)
    volume.devices.set(paths.python, 3n)
    const activity = new RuntimeVolumeActivity(paths)
    try {
      expect(await activity.sample()).toBe(false)
      volume.statFailed.add(paths.venv)
      volume.available -= 256n
      expect(await activity.sample()).toBe(true)
      expect(volume.calls.slice(-2)).toEqual([paths.cache, paths.python])
    } finally { activity.close() }
  })

  it('측정 실패는 그 볼륨만 무시하고 지속 실패 시 기록하며 복구 뒤 다시 확인한다', async () => {
    const paths = runtimePaths(process.platform, '/test/data', '/test/cache', '/test/resources')
    volume.devices.set(paths.cache, 1n)
    volume.devices.set(paths.venv, 2n)
    volume.devices.set(paths.python, 2n)
    volume.availableByPath.set(paths.cache, 1_000_000n)
    volume.availableByPath.set(paths.venv, 2_000_000n)
    const logs: string[] = []
    const activity = new RuntimeVolumeActivity(paths, (message) => logs.push(message))
    try {
      expect(await activity.sample()).toBe(false)
      volume.failed.add(paths.cache)
      volume.availableByPath.set(paths.cache, 1_000_000n - 256n)
      expect(await activity.sample()).toBe(false)
      volume.availableByPath.set(paths.venv, 2_000_000n - 256n)
      expect(await activity.sample()).toBe(true)
      expect(await activity.sample()).toBe(false)
      expect(logs).toEqual(['디스크 여유 공간 확인이 계속 실패해 일부 진행을 감지하지 못할 수 있습니다.'])
      expect(await activity.sample()).toBe(false)
      expect(logs).toHaveLength(1)
      volume.failed.delete(paths.cache)
      expect(await activity.sample()).toBe(true)
      volume.failed.add(paths.cache)
      for (let i = 0; i < 3; i++) expect(await activity.sample()).toBe(false)
      expect(logs).toHaveLength(2)
    } finally { activity.close() }
  })

  it('여유 공간과 출력이 그대로면 3분 뒤 정지하며 측정 실패 로그는 시간을 갱신하지 않는다', async () => {
    const paths = runtimePaths(process.platform, '/test/data', '/test/cache', '/test/resources')
    volume.devices.set(paths.cache, 1n)
    volume.devices.set(paths.venv, 1n)
    volume.devices.set(paths.python, 1n)
    vi.useFakeTimers()
    const logs: string[] = []
    const changes: boolean[] = []
    const activity = new RuntimeVolumeActivity(paths, (message) => logs.push(message))
    const detector = new RuntimeStallDetector(() => activity.sample(), (stalled) => changes.push(stalled))
    try {
      await vi.advanceTimersByTimeAsync(179_999)
      expect(changes).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(changes).toEqual([true])
      volume.available -= 256n
      await vi.advanceTimersByTimeAsync(10_000)
      expect(changes).toEqual([true, false])
      volume.failed.add(paths.cache)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(logs).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(150_000)
      expect(changes).toEqual([true, false, true])
      expect(logs).toHaveLength(1)
    } finally { detector.close(); activity.close() }
  })

  it('가짜 시계에서 출력과 파일 진행이 정지를 해제하고 기준 시간을 갱신한다', async () => {
    vi.useFakeTimers()
    let fileProgress = false
    const changes: boolean[] = []
    const detector = new RuntimeStallDetector(async () => fileProgress, (stalled) => changes.push(stalled))
    try {
      await vi.advanceTimersByTimeAsync(180_000)
      expect(changes).toEqual([true])
      detector.progress()
      expect(changes).toEqual([true, false])
      await vi.advanceTimersByTimeAsync(170_000)
      fileProgress = true
      await vi.advanceTimersByTimeAsync(10_000)
      fileProgress = false
      expect(changes).toEqual([true, false])
      await vi.advanceTimersByTimeAsync(180_000)
      expect(changes).toEqual([true, false, true])
      fileProgress = true
      await vi.advanceTimersByTimeAsync(10_000)
      expect(changes).toEqual([true, false, true, false])
    } finally { detector.close() }
  })

  it('종료 뒤에 늦게 끝난 파일 확인은 상태를 바꾸지 않는다', async () => {
    vi.useFakeTimers()
    let complete: (progressed: boolean) => void = () => {}
    const changes = vi.fn()
    const detector = new RuntimeStallDetector(() => new Promise((resolveSample) => { complete = resolveSample }), changes)
    await vi.advanceTimersByTimeAsync(10_000)
    detector.close()
    complete(true)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(changes).not.toHaveBeenCalled()
  })
})
