import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readDevice, saveDevice } from '@main/deviceChoice'
import { findUnsupportedGpu, unsupportedGpuName } from '@main/gpuSupport'
import { RuntimeManager } from '@main/runtime'
import { runtimePaths } from '@main/runtimeConfig'
import type { RuntimeState } from '@shared/ipc'

const OLD = 'NVIDIA GeForce GTX 1060'

describe('nvidia-smi 연산 버전 읽기', () => {
  it.each(['7.5', '8.9', '10.0', '12.0'])('%s은 지원한다', (version) => {
    expect(unsupportedGpuName(`NVIDIA GeForce, ${version}\n`)).toBeNull()
  })
  it.each(['6.1', '7.0', '5.2'])('%s은 지원하지 않는다', (version) => {
    expect(unsupportedGpuName(`${OLD}, ${version}\r\n`)).toBe(OLD)
  })
  it('여러 장이면 모두 지원하지 않을 때만 첫 카드 이름을 돌려준다', () => {
    expect(unsupportedGpuName(`${OLD}, 6.1\r\nNVIDIA TITAN V, 7.0\r\n`)).toBe(OLD)
    expect(unsupportedGpuName(`${OLD}, 6.1\nNVIDIA GeForce RTX 3060, 8.6\n`)).toBeNull()
    expect(unsupportedGpuName(`${OLD}, 6.1\nNVIDIA TITAN V, [N/A]\n`)).toBeNull()
  })
  it.each(['', '\n', `${OLD}, [N/A]`, OLD, '6.1', ', 6.1', `${OLD}, 6`, 'Field "compute_cap" is not a valid field to query.'])('읽을 수 없는 출력(%j)이면 막지 않는다', (output) => {
    expect(unsupportedGpuName(output)).toBeNull()
  })
  it('이름에 쉼표가 있어도 이름 전체를 읽는다', () => {
    expect(unsupportedGpuName('NVIDIA Quadro, Special, 6.1')).toBe('NVIDIA Quadro, Special')
  })
})

it('cu132 torch가 2.15.0이 아니면 실패한다: 올릴 때 연산 버전 기준 7.5(gpuSupport.ts)를 다시 확인하고 이 버전을 고친다', async () => {
  const project = await readFile(resolve('../pyproject.toml'), 'utf8')
  expect(/^cu132 = (.*)$/m.exec(project)?.[1]).toBe('["torch==2.15.0"]')
})

describe.skipIf(process.platform === 'win32')('가짜 nvidia-smi로 돌린 실행 환경 고르기', () => {
  let temporary: string
  let bin: string
  let states: RuntimeState[]
  beforeEach(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'thebooth-gpu-support-'))
    bin = join(temporary, 'bin')
    states = []
    await cp(resolve('tests/fixtures/runtime_project'), join(temporary, 'resources', 'python'), { recursive: true })
    await mkdir(bin)
    await script('uv', `if [ "$1" = --version ]; then echo "uv 0.13.7"; exit 0; fi
echo "$*" >> "$TEST_ROOT/syncs"
[ -e "$TEST_ROOT/sync-fails" ] && exit 1
mkdir -p "$TEST_ROOT/data/runtime/venv/bin" && : > "$TEST_ROOT/data/runtime/venv/bin/thebooth"`)
  })
  afterEach(async () => { await rm(temporary, { recursive: true, force: true }) })

  async function script(name: string, body: string): Promise<void> {
    await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`)
    await chmod(join(bin, name), 0o755)
  }
  const gpu = (query: string, cuda = '13.2') => script('nvidia-smi', `echo "$*" >> "$TEST_ROOT/probes"
if [ "$1" = "--query-gpu=name,compute_cap" ] && [ "$2" = "--format=csv,noheader" ]; then ${query}; else echo "CUDA Version: ${cuda}"; fi`)
  const unsupported = () => gpu(`echo "${OLD}, 6.1"`)
  const lines = async (name: string) => (await readFile(join(temporary, name), 'utf8').catch(() => '')).split('\n').filter(Boolean)

  function manager(platform: NodeJS.Platform = 'win32'): RuntimeManager {
    const [data, cache, resources] = ['data', 'cache', 'resources'].map((name) => join(temporary, name))
    const made = new RuntimeManager({ platform, data, cache, resources, env: { PATH: `${bin}:/usr/bin:/bin`, TEST_ROOT: temporary }, onState: (state) => states.push(state) })
    Object.assign(made.paths, runtimePaths('darwin', data, cache, resources), { uv: join(bin, 'uv') })
    return made
  }
  const root = () => join(temporary, 'data', 'runtime')
  const choicePath = () => join(root(), 'variant-choice.json')
  async function installGpu(): Promise<void> {
    await gpu('echo "NVIDIA GeForce RTX 3060, 8.6"')
    const first = manager(); await first.start()
    expect(first.getState()).toMatchObject({ status: 'ready', variant: 'cu132' })
    await rm(join(temporary, 'syncs')); await rm(join(temporary, 'probes'))
    states.length = 0
  }
  async function start(force = false, choice?: 'cpu' | 'cu132'): Promise<RuntimeManager> {
    const made = manager()
    if (choice) made.chooseVariant(choice)
    await made.start(force)
    return made
  }

  it('처음 설치할 때 지원하지 않으면 CPU용을 설치하고, 준비하는 동안 이유를 싣는다', async () => {
    await unsupported()
    const made = await start()
    expect(made.getState()).toEqual({ status: 'ready', variant: 'cpu', movedToCpu: undefined })
    const syncing = states.filter((state) => state.status === 'syncing')
    expect(syncing.length).toBeGreaterThan(0)
    for (const state of syncing) expect(state).toMatchObject({ variant: 'cpu', unsupportedGpu: OLD })
    expect((await lines('syncs')).map((line) => line.endsWith('--extra cpu'))).toEqual([true])
  })

  it('CPU용 설치가 실패해도 이유를 싣는다', async () => {
    await unsupported()
    await writeFile(join(temporary, 'sync-fails'), '')
    expect((await start()).getState()).toMatchObject({ status: 'failed', variant: 'cpu', unsupportedGpu: OLD })
  })

  it('다시 시도에서 GPU를 골라도 CPU용으로 준비하고 고른 기록을 지운다', async () => {
    await unsupported()
    expect((await start(false, 'cu132')).getState()).toMatchObject({ status: 'ready', variant: 'cpu' })
    expect(states.find((state) => state.status === 'syncing')).toMatchObject({ unsupportedGpu: OLD })
    await expect(readFile(choicePath())).rejects.toThrow()
  })

  it('이미 GPU용을 쓰고 있으면 다시 받지 않고 CPU로 바꾸고, 다음 실행에서는 알리지 않는다', async () => {
    await installGpu(); await unsupported()
    expect((await start()).getState()).toEqual({ status: 'ready', variant: 'cu132', movedToCpu: OLD })
    expect(readDevice(root())).toBe('cpu')
    expect((await start()).getState()).toEqual({ status: 'ready', variant: 'cu132', movedToCpu: undefined })
    expect(await lines('syncs')).toEqual([])
  })

  it('GPU용을 고른 기록이 있어도 다시 받지 않고 기록만 지우며, 그 뒤 조회에 실패해도 그대로 쓴다', async () => {
    await installGpu(); await unsupported()
    await writeFile(choicePath(), JSON.stringify({ format: 1, variant: 'cu132' }))
    expect((await start()).getState()).toMatchObject({ variant: 'cu132', movedToCpu: OLD })
    await expect(readFile(choicePath())).rejects.toThrow()
    await script('nvidia-smi', 'exit 9')
    expect((await start()).getState()).toEqual({ status: 'ready', variant: 'cu132', movedToCpu: undefined })
    expect(await lines('syncs')).toEqual([])
  })

  async function changeApp(file: string): Promise<void> {
    await writeFile(join(temporary, 'resources', 'python', file), '# 새 버전\n')
  }

  it('앱만 바뀌고 패키지 목록이 같으면 GPU용을 그대로 두고 CPU로 바꾼다', async () => {
    await installGpu(); await unsupported(); await changeApp('fake_thebooth.py')
    expect((await start()).getState()).toEqual({ status: 'ready', variant: 'cu132', movedToCpu: OLD })
    expect(readDevice(root())).toBe('cpu')
  })

  it('업데이트로 패키지 목록이 바뀌면 GPU용을 다시 받지 않고 CPU용으로 준비한다', async () => {
    await installGpu(); await unsupported(); await changeApp('uv.lock')
    expect((await start()).getState()).toMatchObject({ status: 'ready', variant: 'cpu' })
    expect(states.find((state) => state.status === 'syncing')).toMatchObject({ reason: 'update', unsupportedGpu: OLD })
    expect((await lines('syncs')).map((line) => line.endsWith('--extra cpu'))).toEqual([true])
  })

  it('CPU로 바꾼 PC가 CPU용 설치로 넘어간 뒤 지원하는 카드로 바꾸면 GPU로 계산한다', async () => {
    await installGpu(); await unsupported(); await start()
    expect(readDevice(root())).toBe('cpu')
    await changeApp('uv.lock')
    expect((await start()).getState()).toMatchObject({ variant: 'cpu' })
    await gpu('echo "NVIDIA GeForce RTX 3060, 8.6"')
    expect((await start()).getState()).toMatchObject({ variant: 'cu132' })
    expect(readDevice(root())).toBe('auto')
  })

  it('CPU용 설치에 실패하면 CPU 선택을 그대로 둔다', async () => {
    await installGpu(); await unsupported(); await start()
    await changeApp('uv.lock'); await writeFile(join(temporary, 'sync-fails'), '')
    expect((await start()).getState()).toMatchObject({ status: 'failed', variant: 'cpu' })
    expect(readDevice(root())).toBe('cpu')
  })

  it('설치 기록만 남고 실행 파일이 없으면 GPU용 대신 CPU용을 설치한다', async () => {
    await installGpu(); await unsupported()
    await rm(join(root(), 'venv'), { recursive: true })
    expect((await start()).getState()).toEqual({ status: 'ready', variant: 'cpu', movedToCpu: undefined })
    expect((await lines('syncs')).map((line) => line.endsWith('--extra cpu'))).toEqual([true])
  })

  it.each([undefined, 'cu132'] as const)('업데이트에 실패한 뒤 다시 시도하면(고른 값 %s) CPU용으로 준비하고 이유를 싣는다', async (choice) => {
    await installGpu(); await unsupported(); await changeApp('fake_thebooth.py')
    await writeFile(join(temporary, 'sync-fails'), '')
    expect((await start()).getState()).toMatchObject({ status: 'failed' })
    await rm(join(temporary, 'sync-fails')); states.length = 0
    expect((await start(false, choice)).getState()).toMatchObject({ status: 'ready', variant: 'cpu' })
    expect(states.find((state) => state.status === 'syncing')).toMatchObject({ unsupportedGpu: OLD })
    expect((await lines('syncs')).at(-1)).toMatch(/--extra cpu$/)
  })

  it('전체를 다시 구성하면 GPU용 대신 CPU용을 설치한다', async () => {
    await installGpu(); await unsupported()
    await writeFile(choicePath(), JSON.stringify({ format: 1, variant: 'cu132' }))
    expect((await start(true)).getState()).toEqual({ status: 'ready', variant: 'cpu', movedToCpu: undefined })
    expect(states.find((state) => state.status === 'syncing')).toMatchObject({ stage: 'resetting', unsupportedGpu: OLD })
    await expect(readFile(choicePath())).rejects.toThrow()
  })

  it('CPU를 고른 기록이 있으면 카드를 조회하지 않는다', async () => {
    await unsupported()
    expect((await start(false, 'cpu')).getState()).toMatchObject({ status: 'ready', variant: 'cpu' })
    expect(await lines('probes')).toEqual([])
    expect(states.some((state) => 'unsupportedGpu' in state && state.unsupportedGpu)).toBe(false)
  })

  it('연산 버전을 읽지 못하면 지금처럼 진행한다', async () => {
    await gpu('exit 6')
    expect((await start()).getState()).toMatchObject({ status: 'ready', variant: 'cu132' })
    expect(readDevice(root())).toBe('auto')
  })

  it('이미 CPU로 바꿔 둔 PC는 조회에 실패해도 GPU용 설치와 CPU 선택을 유지한다', async () => {
    await installGpu(); await saveDevice(root(), 'cpu')
    await rm(join(bin, 'nvidia-smi'))
    expect((await start()).getState()).toEqual({ status: 'ready', variant: 'cu132', movedToCpu: undefined })
    expect(readDevice(root())).toBe('cpu')
    expect(await lines('syncs')).toEqual([])
  })

  it('윈도우에서만 카드를 조회한다', async () => {
    await unsupported()
    expect(await manager('darwin').findUnsupportedGpu()).toBeNull()
    expect(await lines('probes')).toEqual([])
    expect(await manager().findUnsupportedGpu()).toBe(OLD)
  })

  it('조회 중 취소는 삼키지 않는다', async () => {
    await gpu('exec sleep 5')
    const env = { PATH: `${bin}:/usr/bin:/bin`, TEST_ROOT: temporary }
    const controller = new AbortController()
    const asking = findUnsupportedGpu(env, controller.signal)
    controller.abort()
    await expect(asking).rejects.toThrow()
  })
})
