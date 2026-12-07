import { spawn, spawnSync } from 'node:child_process'
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { describe, expect, it } from 'vitest'
import { RuntimeManager } from '@main/runtime'
import { packagedSidecarLaunch } from '@main/runtimeConfig'
import { SidecarManager } from '@main/sidecar'
import type { RuntimeState, SidecarState } from '@shared/ipc'

const uv = spawnSync('uv', ['--version'], { encoding: 'utf8' })
const python = spawnSync('uv', ['python', 'find', '3.12'], { encoding: 'utf8', cwd: resolve('..') })
const pythonPath = python.status === 0 ? python.stdout.trim() : ''
const supported = uv.status === 0 && Boolean(pythonPath) && ['darwin', 'win32'].includes(process.platform)

async function sourceFiles(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  for (const name of await readdir(root)) result[name] = await readFile(join(root, name), 'utf8')
  return result
}

async function versionFromSidecar(manager: RuntimeManager): Promise<string> {
  let ready: (value: Extract<SidecarState, { status: 'ready' }>) => void = () => {}
  let failed: (error: Error) => void = () => {}
  const state = new Promise<Extract<SidecarState, { status: 'ready' }>>((resolveReady, reject) => {
    const timer = setTimeout(() => reject(new Error('사이드카 준비 시간 초과')), 10_000)
    ready = (value) => { clearTimeout(timer); resolveReady(value) }
    failed = (error) => { clearTimeout(timer); reject(error) }
  })
  const sidecar = new SidecarManager({
    launch: packagedSidecarLaunch(manager.paths, manager.env), rendererUrl: 'app://thebooth/index.html',
    shutdownTimeoutMs: 3_000,
    onState: (value) => {
      if (value.status === 'ready') ready(value)
      if (value.status === 'failed') failed(new Error(value.message))
    }
  })
  try {
    await sidecar.restart()
    const connection = await state
    const response = await fetch(`${connection.baseUrl}/health`, { headers: { Authorization: `Bearer ${connection.token}` } })
    expect(response.status).toBe(200)
    return (await response.json() as { version: string }).version
  } finally { await sidecar.stop() }
}

async function waitForFile(path: string): Promise<void> {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    try { await readFile(path); return } catch { await new Promise((resolveWait) => setTimeout(resolveWait, 50)) }
  }
  throw new Error('테스트 wheel 빌드가 시작되지 않았습니다.')
}

function running(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch { return false }
}

function terminate(pid: number | undefined): void {
  if (pid === undefined) return
  try { process.kill(pid, 'SIGKILL') } catch { /* 외부 제약: process.kill은 이미 끝난 프로세스에 ESRCH를 던진다. */ }
}

async function cancelWithin(manager: RuntimeManager, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      manager.cancel(),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('취소 시간 초과')), timeoutMs) })
    ])
  } finally { clearTimeout(timer) }
}

async function waitForExit(pid: number): Promise<void> {
  const deadline = Date.now() + 3_000
  while (running(pid) && Date.now() < deadline) await new Promise((resolveWait) => setTimeout(resolveWait, 50))
  expect(running(pid)).toBe(false)
}

async function verifyStdinEof(manager: RuntimeManager): Promise<void> {
  const child = spawn(manager.paths.executable, ['serve', '--port', '0'], {
    cwd: manager.paths.root,
    env: { ...manager.env, THEBOOTH_TOKEN: 'x'.repeat(40), THEBOOTH_ALLOWED_ORIGINS: 'app://thebooth' },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  try {
    const line = await new Promise<string>((resolveLine, reject) => {
      const timer = setTimeout(() => reject(new Error('준비 응답 시간 초과')), 10_000)
      child.once('error', (error) => { clearTimeout(timer); reject(error) })
      createInterface({ input: child.stdout }).once('line', (value) => { clearTimeout(timer); resolveLine(value) })
    })
    expect(JSON.parse(line)).toMatchObject({ event: 'ready', port: expect.any(Number) })
    const exited = new Promise<number | null>((resolveExit, reject) => {
      const timer = setTimeout(() => reject(new Error('stdin EOF 종료 시간 초과')), 8_000)
      child.once('close', (code) => { clearTimeout(timer); resolveExit(code) })
    })
    child.stdin.end()
    expect(await exited).toBe(0)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
}

describe.skipIf(!supported)('실제 uv 실행 환경', () => {
  it('설치, 재사용, 소스 갱신, 진행 중 취소, 실패와 재시도를 처리한다', async () => {
    const temporary = await mkdtemp(join(tmpdir(), 'thebooth-runtime-test-'))
    const resources = join(temporary, 'resources')
    const source = join(resources, 'python')
    await cp(resolve('tests/fixtures/runtime_project'), source, { recursive: true })
    const original = await sourceFiles(source)
    const states: RuntimeState[] = []
    const makeManager = () => new RuntimeManager({
      platform: process.platform, data: join(temporary, 'data'), cache: join(temporary, 'cache'), resources,
      uvPath: 'uv', python: pythonPath, managedPython: false,
      env: { ...process.env, HOME: temporary, USERPROFILE: temporary, XDG_DATA_HOME: join(temporary, 'xdg-data'), XDG_CACHE_HOME: join(temporary, 'xdg-cache'), UV_OFFLINE: '1', PYTHONPATH: '/invalid' },
      onState: (state) => states.push(state)
    })
    let manager = makeManager()
    let uvPid: number | undefined
    let backendPid: number | undefined
    let restrictedDir: string | undefined
    try {
      expect(manager.env.UV_OFFLINE).toBeUndefined()
      const missingUv = new RuntimeManager({
        platform: process.platform, data: join(temporary, 'missing-uv-data'), cache: join(temporary, 'missing-uv-cache'),
        resources, uvPath: join(temporary, 'missing-uv'), env: process.env
      })
      await missingUv.start()
      expect(missingUv.getState()).toMatchObject({ status: 'failed', message: '처리 엔진 설치 도구(uv)를 찾지 못했습니다.' })
      const missingFiles = new RuntimeManager({
        platform: process.platform, data: join(temporary, 'missing-file-data'), cache: join(temporary, 'missing-file-cache'),
        resources: join(temporary, 'missing-resources'), uvPath: 'uv', env: process.env
      })
      await missingFiles.start()
      expect(missingFiles.getState()).toMatchObject({ status: 'failed', message: '실행 환경 파일을 준비하지 못했습니다.' })
      if (process.platform === 'darwin') {
        const failingUv = join(temporary, 'failing-uv')
        await writeFile(failingUv, '#!/bin/sh\n/bin/chmod a-x "$0"\nprintf "uv 0.13.7\\n"\n', { mode: 0o700 })
        const launchFailure = new RuntimeManager({
          platform: process.platform, data: join(temporary, 'launch-fail-data'), cache: join(temporary, 'launch-fail-cache'),
          resources, uvPath: failingUv, env: process.env
        })
        await launchFailure.start()
        expect(launchFailure.getState()).toMatchObject({ status: 'failed', message: '처리 엔진 설치 도구(uv)를 실행하지 못했습니다.' })
      }
      const initial = manager.start()
      expect(manager.start()).toBe(initial)
      await initial
      expect(manager.getState()).toMatchObject({ status: 'ready', variant: expect.stringMatching(process.platform === 'win32' ? /^(cpu|cu132)$/ : /^default$/) })
      expect(states.some((state) => state.status === 'syncing' && state.stage === 'installing')).toBe(true)
      expect(await sourceFiles(source)).toEqual(original)
      const firstState = JSON.parse(await readFile(manager.paths.state, 'utf8')) as Record<string, unknown>
      expect(firstState).toMatchObject({ format: 2, variant: expect.stringMatching(process.platform === 'win32' ? /^(cpu|cu132)$/ : /^default$/), uvVersion: expect.any(String), resourceHash: expect.any(String), lockHash: expect.any(String), syncArgsHash: expect.any(String), completedAt: expect.any(String) })
      expect(await versionFromSidecar(manager)).toBe('fixture-1')
      await verifyStdinEof(manager)

      states.length = 0
      await manager.start()
      expect(manager.getState().status).toBe('ready')
      expect(states.some((state) => state.status === 'syncing')).toBe(false)
      expect(JSON.parse(await readFile(manager.paths.state, 'utf8'))).toEqual(firstState)

      const venvMarker = join(manager.paths.venv, 'old-environment-marker')
      const pythonMarker = join(manager.paths.python, 'old-python-marker')
      const cacheMarker = join(manager.paths.cache, 'retained-cache-marker')
      await writeFile(venvMarker, 'old')
      await mkdir(manager.paths.python, { recursive: true })
      await writeFile(pythonMarker, 'old')
      await writeFile(cacheMarker, 'keep')
      await writeFile(manager.paths.state, JSON.stringify({ ...firstState, syncArgsHash: 'changed-command' }))
      states.length = 0
      await manager.start()
      expect(manager.getState().status).toBe('ready')
      expect(states.some((state) => state.status === 'syncing' && state.reason === 'update')).toBe(true)
      expect(await readFile(venvMarker, 'utf8')).toBe('old')
      expect(await readFile(pythonMarker, 'utf8')).toBe('old')

      states.length = 0
      await manager.start(true)
      expect(manager.getState().status).toBe('ready')
      expect(states.some((state) => state.status === 'syncing' && state.reason === 'rebuild' && state.stage === 'resetting')).toBe(true)
      await expect(readFile(venvMarker)).rejects.toThrow()
      await expect(readFile(pythonMarker)).rejects.toThrow()
      expect(await readFile(cacheMarker, 'utf8')).toBe('keep')
      expect(await versionFromSidecar(manager)).toBe('fixture-1')

      await writeFile(venvMarker, 'old')
      const failedRebuild = new RuntimeManager({
        platform: process.platform, data: join(temporary, 'data'), cache: join(temporary, 'cache'), resources,
        uvPath: join(temporary, 'missing-uv'), env: process.env
      })
      await failedRebuild.start(true)
      expect(failedRebuild.getState()).toMatchObject({ status: 'failed', message: '처리 엔진 설치 도구(uv)를 찾지 못했습니다.' })
      expect(JSON.parse(await readFile(join(manager.paths.root, '.runtime-update.json'), 'utf8'))).toMatchObject({ reason: 'rebuild' })
      manager = makeManager()
      states.length = 0
      await manager.start()
      expect(manager.getState().status).toBe('ready')
      expect(states.some((state) => state.status === 'syncing' && state.reason === 'rebuild' && state.stage === 'resetting')).toBe(true)
      await expect(readFile(venvMarker)).rejects.toThrow()
      await expect(readFile(join(manager.paths.root, '.runtime-update.json'))).rejects.toThrow()

      if (process.platform === 'darwin') {
        await writeFile(venvMarker, 'old')
        restrictedDir = manager.paths.root
        await chmod(restrictedDir, 0)
        await manager.start(true)
        expect(manager.getState().status).toBe('failed')
        await chmod(restrictedDir, 0o700)
        restrictedDir = undefined
        states.length = 0
        await manager.start()
        expect(manager.getState().status).toBe('ready')
        expect(states.some((state) => state.status === 'syncing' && state.reason === 'rebuild')).toBe(true)
        await expect(readFile(venvMarker)).rejects.toThrow()

        restrictedDir = join(manager.paths.venv, 'restricted')
        await mkdir(restrictedDir)
        await writeFile(join(restrictedDir, 'locked'), 'locked')
        await chmod(restrictedDir, 0)
        await manager.start(true)
        expect(manager.getState()).toMatchObject({ status: 'failed', message: expect.stringContaining('기존 실행 환경을 지우지 못했습니다') })
        expect(JSON.parse(await readFile(join(manager.paths.root, '.runtime-update.json'), 'utf8'))).toMatchObject({ reason: 'rebuild' })
        await chmod(restrictedDir, 0o700)
        restrictedDir = undefined
        manager = makeManager()
        states.length = 0
        await manager.start()
        expect(manager.getState().status).toBe('ready')
        expect(states.some((state) => state.status === 'syncing' && state.reason === 'rebuild')).toBe(true)
      }

      await rm(manager.paths.executable)
      states.length = 0
      await manager.start()
      expect(manager.getState().status).toBe('ready')
      expect(states.some((state) => state.status === 'syncing')).toBe(true)

      await writeFile(join(source, 'fake_thebooth.py'), original['fake_thebooth.py'].replace('fixture-1', 'fixture-2'))
      states.length = 0
      await manager.start()
      expect(manager.getState().status).toBe('ready')
      expect(states.some((state) => state.status === 'syncing' && state.reason === 'update')).toBe(true)
      expect(await versionFromSidecar(manager)).toBe('fixture-2')

      await mkdir(join(manager.paths.root, '.project-stale'))
      await writeFile(join(manager.paths.root, '.project-old-stale'), 'stale')
      await writeFile(join(source, 'slow.flag'), 'slow')
      const installing = manager.start()
      await waitForFile(join(manager.paths.project, 'build.started'))
      uvPid = manager.processId
      backendPid = Number(await readFile(join(manager.paths.project, 'build.started'), 'utf8'))
      expect(uvPid).toBeTypeOf('number')
      expect(Number.isSafeInteger(backendPid) && backendPid > 0 && running(backendPid)).toBe(true)
      expect((await readdir(manager.paths.root)).filter((entry) => entry.startsWith('.project-'))).toEqual([])
      const cancelStarted = Date.now()
      await cancelWithin(manager, 10_000)
      expect(Date.now() - cancelStarted).toBeLessThan(10_000)
      await installing
      expect(manager.getState().status).toBe('cancelled')
      await expect(readFile(manager.paths.state)).rejects.toThrow()
      expect(JSON.parse(await readFile(join(manager.paths.root, '.runtime-update.json'), 'utf8'))).toMatchObject({ reason: 'update' })
      if (uvPid) await waitForExit(uvPid)
      await waitForExit(backendPid)
      uvPid = undefined
      backendPid = undefined

      await rm(join(source, 'slow.flag'))
      await writeFile(join(source, 'uv.lock'), 'invalid lock')
      manager = makeManager()
      states.length = 0
      await manager.start()
      expect(manager.getState()).toMatchObject({ status: 'failed', message: expect.stringMatching(/종료 코드 \d+/), logs: expect.arrayContaining([expect.stringContaining('uv sync')]) })
      expect(states.some((state) => state.status === 'syncing' && state.reason === 'update')).toBe(true)
      await expect(readFile(manager.paths.state)).rejects.toThrow()
      await writeFile(join(source, 'uv.lock'), original['uv.lock'])
      manager = makeManager()
      states.length = 0
      await manager.start()
      expect(manager.getState().status).toBe('ready')
      expect(states.some((state) => state.status === 'syncing' && state.reason === 'update')).toBe(true)
      await expect(readFile(join(manager.paths.root, '.runtime-update.json'))).rejects.toThrow()
      expect(await versionFromSidecar(manager)).toBe('fixture-2')

      await writeFile(join(source, 'slow.flag'), 'slow')
      states.length = 0
      const rebuilding = manager.start(true)
      await waitForFile(join(manager.paths.project, 'build.started'))
      uvPid = manager.processId
      backendPid = Number(await readFile(join(manager.paths.project, 'build.started'), 'utf8'))
      expect(states.some((state) => state.status === 'syncing' && state.reason === 'rebuild')).toBe(true)
      await cancelWithin(manager, 10_000)
      await rebuilding
      expect(manager.getState().status).toBe('cancelled')
      if (uvPid) await waitForExit(uvPid)
      await waitForExit(backendPid)
      uvPid = undefined
      backendPid = undefined
      expect(JSON.parse(await readFile(join(manager.paths.root, '.runtime-update.json'), 'utf8'))).toMatchObject({ reason: 'rebuild' })

      await rm(join(source, 'slow.flag'))
      await writeFile(join(source, 'uv.lock'), 'invalid lock')
      manager = makeManager()
      states.length = 0
      await manager.start()
      expect(manager.getState()).toMatchObject({ status: 'failed', message: expect.stringMatching(/종료 코드 \d+/) })
      expect(states.some((state) => state.status === 'syncing' && state.reason === 'rebuild')).toBe(true)
      expect(JSON.parse(await readFile(join(manager.paths.root, '.runtime-update.json'), 'utf8'))).toMatchObject({ reason: 'rebuild' })
      await writeFile(join(source, 'uv.lock'), original['uv.lock'])
      manager = makeManager()
      states.length = 0
      await manager.start()
      expect(manager.getState().status).toBe('ready')
      expect(states.some((state) => state.status === 'syncing' && state.reason === 'rebuild')).toBe(true)
      expect(await readFile(cacheMarker, 'utf8')).toBe('keep')
      expect(await versionFromSidecar(manager)).toBe('fixture-2')
    } finally {
      if (restrictedDir) await chmod(restrictedDir, 0o700).catch(() => {})
      terminate(backendPid)
      terminate(uvPid)
      await cancelWithin(manager, 5_000).catch(() => {})
      await rm(temporary, { recursive: true, force: true })
    }
  }, 75_000)
})
