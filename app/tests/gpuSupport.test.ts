import { readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readDevice, saveDevice } from '@main/deviceChoice'
import { findGpuCard, findGpuDriver, readGpuCard, readGpuDriver } from '@main/gpuSupport'
import { FakeGpuPc, MODERN } from './fakeGpuPc'

const OLD = 'NVIDIA GeForce GTX 770'
const REASON = { cause: 'unsupported', card: OLD }

describe('nvidia-smi 연산 버전 읽기', () => {
  it.each(['7.5', '8.9', '10.0', '12.0'])('%s은 최신 카드다', (version) => {
    expect(readGpuCard(`NVIDIA GeForce, ${version}\n`)).toEqual({ kind: 'modern' })
  })
  it.each(['5.0', '5.2', '6.1', '7.0', '7.4'])('%s은 구형 카드다', (version) => {
    expect(readGpuCard(`${OLD}, ${version}\r\n`)).toEqual({ kind: 'legacy', name: OLD })
  })
  it.each(['3.0', '3.7', '4.9'])('%s은 지원하지 않는다', (version) => {
    expect(readGpuCard(`${OLD}, ${version}\r\n`)).toEqual({ kind: 'unsupported', name: OLD })
  })
  it('여러 장이면 연산 버전이 가장 높은 카드로 정하고, 같으면 첫 카드 이름을 쓴다', () => {
    expect(readGpuCard(`${OLD}, 3.0\r\nNVIDIA TITAN V, 7.0\r\n`)).toEqual({ kind: 'legacy', name: 'NVIDIA TITAN V' })
    expect(readGpuCard(`NVIDIA TITAN V, 7.0\n${OLD}, 3.0\n`)).toEqual({ kind: 'legacy', name: 'NVIDIA TITAN V' })
    expect(readGpuCard(`${OLD}, 3.0\nNVIDIA GeForce RTX 3060, 8.6\n`)).toEqual({ kind: 'modern' })
    expect(readGpuCard(`${OLD}, 3.0\nNVIDIA GeForce GTX 780, 3.0\n`)).toEqual({ kind: 'unsupported', name: OLD })
  })
  it('한 줄이라도 읽을 수 없으면 모르는 카드로 보되, 최신 카드가 있으면 최신으로 본다', () => {
    expect(readGpuCard(`${OLD}, 6.1\nNVIDIA TITAN V, [N/A]\n`)).toEqual({ kind: 'unknown' })
    expect(readGpuCard('NVIDIA TITAN V, [N/A]\nNVIDIA GeForce RTX 3060, 8.6\n')).toEqual({ kind: 'modern' })
  })
  it.each(['', '\n', `${OLD}, [N/A]`, OLD, '6.1', ', 6.1', `${OLD}, 6`, 'Field "compute_cap" is not a valid field to query.'])('읽을 수 없는 출력(%j)이면 모르는 카드다', (output) => {
    expect(readGpuCard(output)).toEqual({ kind: 'unknown' })
  })
  it('이름에 쉼표가 있어도 이름 전체를 읽는다', () => {
    expect(readGpuCard('NVIDIA Quadro, Special, 6.1')).toEqual({ kind: 'legacy', name: 'NVIDIA Quadro, Special' })
  })
})

describe('nvidia-smi 드라이버 읽기', () => {
  const driver621Header = (version: string) => `| NVIDIA-SMI 621.24                 KMD Version: 621.24        CUDA UMD Version: ${version}     |`
  it.each([
    ['11.8', false, false], ['12.5', false, false], ['12.6', true, false], ['12.9', true, false], ['13.0', true, false],
    ['13.1', true, false], ['13.2', true, true], ['13.5', true, true], ['14.0', true, true]
  ])('CUDA %s은 두 머리글 모두에서 읽고 12.6용 %s, 13.2용 %s', (version, cu126, cu132) => {
    expect(readGpuDriver(`| CUDA Version: ${version} |`)).toEqual({ cu126, cu132 })
    expect(readGpuDriver(driver621Header(version))).toEqual({ cu126, cu132 })
  })
  it.each(['', 'CUDA Version: invalid', 'nvidia-smi not found'])('읽을 수 없는 출력(%j)이면 모른다고 한다', (output) => {
    expect(readGpuDriver(output)).toBe('unknown')
  })
})

it('cu132 torch가 2.15.0이 아니면 실패한다: 올릴 때 연산 버전 기준 7.5(gpuSupport.ts)를 다시 확인하고 이 버전을 고친다', async () => {
  const project = await readFile(resolve('../pyproject.toml'), 'utf8')
  expect(/^cu132 = (.*)$/m.exec(project)?.[1]).toBe('["torch==2.15.0"]')
})

it('cu126 torch는 2.14.1로 고정한다: CUDA 12.6 빌드가 나온 마지막 버전이라 torch를 올려도 그대로 둔다', async () => {
  const project = await readFile(resolve('../pyproject.toml'), 'utf8')
  expect(/^cu126 = (.*)$/m.exec(project)?.[1]).toBe('["torch==2.14.1"]')
  const lock = await readFile(resolve('../uv.lock'), 'utf8')
  expect(lock.match(/^version = ".*\+cu126"$/gm)).toEqual(['version = "2.14.1+cu126"'])
})

describe.skipIf(process.platform === 'win32')('가짜 nvidia-smi로 돌린 실행 환경 고르기', () => {
  let pc: FakeGpuPc
  beforeEach(async () => { pc = await FakeGpuPc.create() })
  afterEach(() => pc.remove())
  const unsupported = () => pc.gpu(`echo "${OLD}, 3.0"`)
  const installGpu = async () => { expect(await pc.installedWith(MODERN)).toMatchObject({ status: 'ready', variant: 'cu132' }) }

  it('처음 설치할 때 지원하지 않으면 CPU용을 설치하고, 준비하는 동안 이유를 싣는다', async () => {
    await unsupported()
    expect(await pc.start()).toEqual({ status: 'ready', variant: 'cpu', movedToCpu: undefined })
    const syncing = pc.states.filter((state) => state.status === 'syncing')
    expect(syncing.length).toBeGreaterThan(0)
    for (const state of syncing) expect(state).toMatchObject({ variant: 'cpu', cpuReason: REASON })
    expect(await pc.installs()).toEqual(['cpu'])
  })

  it('CPU용 설치가 실패해도 이유를 싣는다', async () => {
    await unsupported()
    await pc.failInstalls(true)
    expect(await pc.start()).toMatchObject({ status: 'failed', variant: 'cpu', cpuReason: REASON })
  })

  it('다시 시도에서 GPU를 골라도 CPU용으로 준비하고 고른 기록을 지운다', async () => {
    await unsupported()
    expect(await pc.start(false, 'gpu')).toMatchObject({ status: 'ready', variant: 'cpu' })
    expect(pc.states.find((state) => state.status === 'syncing')).toMatchObject({ cpuReason: REASON })
    expect(await pc.recordedChoice()).toBeNull()
  })

  it('이미 GPU용을 쓰고 있으면 다시 받지 않고 CPU로 바꾸고, 다음 실행에서는 알리지 않는다', async () => {
    await installGpu(); await unsupported()
    expect(await pc.start()).toEqual({ status: 'ready', variant: 'cu132', movedToCpu: OLD })
    expect(readDevice(pc.root)).toBe('cpu')
    expect(await pc.start()).toEqual({ status: 'ready', variant: 'cu132', movedToCpu: undefined })
    expect(await pc.installs()).toEqual([])
  })

  it('GPU용을 고른 기록이 있어도 다시 받지 않고 기록만 지우며, 그 뒤 조회에 실패해도 그대로 쓴다', async () => {
    await installGpu(); await unsupported()
    await pc.recordChoice('cu132')
    expect(await pc.start()).toMatchObject({ variant: 'cu132', movedToCpu: OLD })
    expect(await pc.recordedChoice()).toBeNull()
    await pc.script('nvidia-smi', 'exit 9')
    expect(await pc.start()).toEqual({ status: 'ready', variant: 'cu132', movedToCpu: undefined })
    expect(await pc.installs()).toEqual([])
  })

  it('앱만 바뀌고 패키지 목록이 같으면 GPU용을 그대로 두고 CPU로 바꾼다', async () => {
    await installGpu(); await unsupported(); await pc.changeApp('fake_thebooth.py')
    expect(await pc.start()).toEqual({ status: 'ready', variant: 'cu132', movedToCpu: OLD })
    expect(readDevice(pc.root)).toBe('cpu')
  })

  it('업데이트로 패키지 목록이 바뀌면 GPU용을 다시 받지 않고 CPU용으로 준비한다', async () => {
    await installGpu(); await unsupported(); await pc.changeApp('uv.lock')
    expect(await pc.start()).toMatchObject({ status: 'ready', variant: 'cpu' })
    expect(pc.states.find((state) => state.status === 'syncing')).toMatchObject({ reason: 'update', cpuReason: REASON })
    expect(await pc.installs()).toEqual(['cpu'])
  })

  it('CPU로 바꾼 PC가 CPU용 설치로 넘어간 뒤 지원하는 카드로 바꾸면 GPU로 계산한다', async () => {
    await installGpu(); await unsupported(); await pc.start()
    expect(readDevice(pc.root)).toBe('cpu')
    await pc.changeApp('uv.lock')
    expect(await pc.start()).toMatchObject({ variant: 'cpu' })
    await pc.gpu(MODERN)
    expect(await pc.start()).toMatchObject({ variant: 'cu132' })
    expect(readDevice(pc.root)).toBe('auto')
  })

  it('CPU용 설치에 실패하면 CPU 선택을 그대로 둔다', async () => {
    await installGpu(); await unsupported(); await pc.start()
    await pc.changeApp('uv.lock'); await pc.failInstalls(true)
    expect(await pc.start()).toMatchObject({ status: 'failed', variant: 'cpu' })
    expect(readDevice(pc.root)).toBe('cpu')
  })

  it('설치 기록만 남고 실행 파일이 없으면 GPU용 대신 CPU용을 설치한다', async () => {
    await installGpu(); await unsupported()
    await rm(join(pc.root, 'venv'), { recursive: true })
    expect(await pc.start()).toEqual({ status: 'ready', variant: 'cpu', movedToCpu: undefined })
    expect(await pc.installs()).toEqual(['cpu'])
  })

  it.each([undefined, 'gpu'] as const)('업데이트에 실패한 뒤 다시 시도하면(고른 값 %s) CPU용으로 준비하고 이유를 싣는다', async (choice) => {
    await installGpu(); await unsupported(); await pc.changeApp('fake_thebooth.py')
    await pc.failInstalls(true)
    expect(await pc.start()).toMatchObject({ status: 'failed' })
    await pc.failInstalls(false); pc.states.length = 0
    expect(await pc.start(false, choice)).toMatchObject({ status: 'ready', variant: 'cpu' })
    expect(pc.states.find((state) => state.status === 'syncing')).toMatchObject({ cpuReason: REASON })
    expect((await pc.installs()).at(-1)).toBe('cpu')
  })

  it('전체를 다시 구성하면 GPU용 대신 CPU용을 설치한다', async () => {
    await installGpu(); await unsupported()
    await pc.recordChoice('cu132')
    expect(await pc.start(true)).toEqual({ status: 'ready', variant: 'cpu', movedToCpu: undefined })
    expect(pc.states.find((state) => state.status === 'syncing')).toMatchObject({ stage: 'resetting', cpuReason: REASON })
    expect(await pc.recordedChoice()).toBeNull()
  })

  it('CPU를 고른 기록이 있으면 카드를 조회하지 않는다', async () => {
    await unsupported()
    expect(await pc.start(false, 'cpu')).toMatchObject({ status: 'ready', variant: 'cpu' })
    expect(await pc.probes()).toEqual([])
    expect(pc.states.some((state) => 'cpuReason' in state && state.cpuReason)).toBe(false)
  })

  it('연산 버전을 읽지 못하면 지금처럼 진행한다', async () => {
    await pc.gpu('exit 6')
    expect(await pc.start()).toMatchObject({ status: 'ready', variant: 'cu132' })
    expect(readDevice(pc.root)).toBe('auto')
  })

  it('이미 CPU로 바꿔 둔 PC는 조회에 실패해도 GPU용 설치와 CPU 선택을 유지한다', async () => {
    await installGpu(); await saveDevice(pc.root, 'cpu')
    await pc.removeNvidiaSmi()
    expect(await pc.start()).toEqual({ status: 'ready', variant: 'cu132', movedToCpu: undefined })
    expect(readDevice(pc.root)).toBe('cpu')
    expect(await pc.installs()).toEqual([])
  })

  it('윈도우에서만 카드를 조회한다', async () => {
    await unsupported()
    expect(await pc.manager('darwin').gpuRefusal()).toBeNull()
    expect(await pc.probes()).toEqual([])
    expect(await pc.manager().gpuRefusal()).toBe('unsupported-gpu')
  })

  it('조회 중 취소는 삼키지 않는다', async () => {
    await pc.gpu('exec sleep 5')
    const controller = new AbortController()
    const card = findGpuCard(pc.env, controller.signal)
    controller.abort()
    await expect(card).rejects.toThrow()
    await expect(findGpuDriver(pc.env, controller.signal)).rejects.toThrow()
  })
})
