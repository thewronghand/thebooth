import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readDevice, saveDevice } from '@main/deviceChoice'
import { FakeGpuPc, MODERN } from './fakeGpuPc'

const CARD = 'NVIDIA GeForce GTX 1060'
const LEGACY = `echo "${CARD}, 6.1"`
const driver = (version: string) => `echo "| NVIDIA-SMI 580.10  CUDA UMD Version: ${version} |"`
const UNREADABLE = 'exit 9'
const REASON = { cause: 'old-driver', card: CARD }

describe.skipIf(process.platform === 'win32')('구형 그래픽카드 PC의 실행 환경', () => {
  let pc: FakeGpuPc
  beforeEach(async () => { pc = await FakeGpuPc.create() })
  afterEach(() => pc.remove())
  const legacyPc = (version = '13.0') => pc.gpu(LEGACY, driver(version))
  const ready = (variant: string) => ({ status: 'ready', variant })

  it('처음 설치할 때 CPU용 대신 cu126을 받고, 다음 실행에서는 다시 받지 않는다', async () => {
    await legacyPc()
    expect(await pc.start()).toEqual(ready('cu126'))
    expect(await pc.start()).toEqual(ready('cu126'))
    expect(await pc.installs()).toEqual(['cu126'])
    expect(readDevice(pc.root)).toBe('auto')
  })

  it('CPU용이 자동으로 깔렸던 PC는 앱을 켜면 cu126으로 바뀐다', async () => {
    expect(await pc.installedWith(UNREADABLE, UNREADABLE)).toEqual(ready('cpu'))
    await legacyPc()
    expect(await pc.start()).toEqual(ready('cu126'))
    expect(await pc.installs()).toEqual(['cu126'])
  })

  it('CPU를 직접 고른 PC는 그대로 둔다', async () => {
    await legacyPc()
    expect(await pc.start(false, 'cpu')).toEqual(ready('cpu'))
    await pc.changeApp('uv.lock')
    expect(await pc.start()).toEqual(ready('cpu'))
    expect(await pc.probes()).toEqual([])
  })

  it.each([null, 'cu132'])('cu132가 깔렸던 PC는 cu126으로 바뀐다(예전 기록: %s)', async (choice) => {
    expect(await pc.installedWith(MODERN)).toEqual(ready('cu132'))
    if (choice) await pc.recordChoice(choice)
    await legacyPc()
    expect(await pc.start()).toEqual(ready('cu126'))
    expect(await pc.installs()).toEqual(['cu126'])
  })

  it('CPU로 전환한 cu132 PC는 업데이트 뒤 CPU용으로 바뀌고, 그다음 실행에서도 CPU로 남는다', async () => {
    await pc.installedWith(MODERN); await saveDevice(pc.root, 'cpu'); await legacyPc()
    expect(await pc.start()).toEqual({ ...ready('cu132'), reinstallForGpu: true })
    expect(await pc.installs()).toEqual([])
    await pc.changeApp('uv.lock')
    expect(await pc.start()).toEqual(ready('cpu'))
    expect(await pc.recordedChoice()).toBe('cpu'); expect(readDevice(pc.root)).toBe('auto')
    expect(await pc.start()).toEqual(ready('cpu'))
    expect(await pc.installs()).toEqual(['cpu'])
  })

  it('CPU로 전환한 PC에서 CPU용 설치에 실패하면 선택을 저장하지 않고, 다시 시도에 성공하면 저장한다', async () => {
    await pc.installedWith(MODERN); await pc.recordChoice('cu132'); await saveDevice(pc.root, 'cpu')
    await legacyPc(); await pc.changeApp('uv.lock'); await pc.failInstalls(true)
    expect(await pc.start()).toMatchObject({ status: 'failed', variant: 'cpu' })
    expect(await pc.recordedChoice()).toBe('cu132'); expect(readDevice(pc.root)).toBe('cpu')
    await pc.failInstalls(false)
    expect(await pc.start()).toEqual(ready('cpu'))
    expect(await pc.recordedChoice()).toBe('cpu'); expect(readDevice(pc.root)).toBe('auto')
  })

  it('CPU용 설치를 취소해도 선택을 저장하지 않는다', async () => {
    await pc.installedWith(MODERN); await saveDevice(pc.root, 'cpu'); await legacyPc(); await pc.changeApp('uv.lock')
    await pc.hangInstalls()
    const made = pc.manager()
    const operation = made.start()
    await expect.poll(pc.installs.bind(pc)).toEqual(['cpu'])
    await made.cancel(); await operation
    expect(made.getState()).toMatchObject({ status: 'cancelled', variant: 'cpu' })
    expect(await pc.recordedChoice()).toBeNull(); expect(readDevice(pc.root)).toBe('cpu')
  })

  it('CPU로 전환한 cu126 PC는 업데이트와 실패 뒤에도 cu126과 CPU 선택을 유지한다', async () => {
    await pc.installedWith(LEGACY, driver('13.0')); await saveDevice(pc.root, 'cpu')
    await pc.changeApp('uv.lock'); await pc.failInstalls(true)
    expect(await pc.start()).toMatchObject({ status: 'failed', variant: 'cu126' })
    await pc.failInstalls(false)
    expect(await pc.start()).toEqual(ready('cu126'))
    expect(await pc.recordedChoice()).toBeNull(); expect(readDevice(pc.root)).toBe('cpu')
  })

  it('cu126으로 바꾸다 실패해도 다시 시도하면 이어서 바꾸고, CPU를 고르면 CPU용으로 준비한다', async () => {
    await pc.installedWith(MODERN); await legacyPc(); await pc.failInstalls(true)
    expect(await pc.start()).toMatchObject({ status: 'failed', variant: 'cu126' })
    await pc.failInstalls(false)
    expect(await pc.start()).toEqual(ready('cu126'))
    expect(await pc.start(false, 'cpu')).toEqual(ready('cpu'))
    expect(await pc.recordedChoice()).toBe('cpu')
  })

  it('환경 설정에서 GPU를 고르면 저장된 CPU 선택을 풀고 cu126으로 다시 구성한다', async () => {
    await pc.installedWith(MODERN); await saveDevice(pc.root, 'cpu'); await legacyPc()
    expect(await pc.start(true, 'gpu')).toEqual(ready('cu126'))
    expect(readDevice(pc.root)).toBe('auto'); expect(await pc.recordedChoice()).toBe('gpu')
  })

  it('드라이버가 오래됐으면 CPU용으로 하고 이유를 실으며, 드라이버를 올리고 켜면 cu126으로 바뀐다', async () => {
    await legacyPc('12.5')
    expect(await pc.start(false, 'gpu')).toEqual(ready('cpu'))
    const syncing = pc.states.filter((state) => state.status === 'syncing')
    expect(syncing.length).toBeGreaterThan(0)
    for (const state of syncing) expect(state).toMatchObject({ variant: 'cpu', cpuReason: REASON })
    expect(await pc.recordedChoice()).toBeNull()
    expect(await pc.manager().gpuRefusal()).toBe('old-driver')
    await legacyPc('12.6')
    expect(await pc.manager().gpuRefusal()).toBeNull()
    expect(await pc.start()).toEqual(ready('cu126'))
    expect(await pc.installs()).toEqual(['cpu', 'cu126'])
  })

  it('조회에 실패하면 cu126을 유지하고, nvidia-smi가 없어지면 CPU용으로 바꾼다', async () => {
    await pc.installedWith(LEGACY, driver('13.0'))
    for (const [card, header] of [[UNREADABLE, driver('13.0')], [UNREADABLE, UNREADABLE], [LEGACY, UNREADABLE]]) {
      await pc.gpu(card, header)
      expect(await pc.start()).toEqual(ready('cu126'))
    }
    expect(await pc.installs()).toEqual([])
    await pc.removeNvidiaSmi()
    expect(await pc.start()).toEqual(ready('cpu'))
  })
})
