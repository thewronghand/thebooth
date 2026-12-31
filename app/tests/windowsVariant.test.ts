import { describe, expect, it, vi } from 'vitest'
import { readGpuCard, readGpuDriver, type GpuCard, type GpuDriver } from '@main/gpuSupport'
import { gpuInstallMatches, gpuRefusal, planWindowsVariant, recordedWindowsChoice, recordedWindowsVariant, type WindowsPlan, type WindowsSituation } from '@main/windowsVariant'

const CARD = 'NVIDIA GeForce GTX 1060'
const card = (version: string): GpuCard => readGpuCard(`${CARD}, ${version}`)
const cuda = (version: string): GpuDriver => readGpuDriver(`CUDA Version: ${version}`)
const legacy = card('6.1'); const modern = card('8.6'); const unsupported = card('3.0'); const unknown = card('[N/A]')
const OLD_DRIVER = { variant: 'cpu', cpuReason: { cause: 'old-driver', card: CARD }, whenReady: { device: 'auto' } }

function plan(found: GpuCard, driver: GpuDriver, situation: Partial<WindowsSituation> = {}): Promise<WindowsPlan> {
  return planWindowsVariant({ device: 'auto', gpuInstallUsable: false, ...situation }, { card: async () => found, driver: async () => driver })
}

it('CPU를 고른 기록이 있으면 카드도 드라이버도 조회하지 않는다', async () => {
  const probe = { card: vi.fn(async () => legacy), driver: vi.fn(async () => cuda('13.0')) }
  expect(await planWindowsVariant({ chosen: 'cpu', previous: 'cu126', device: 'auto', gpuInstallUsable: true }, probe)).toEqual({ variant: 'cpu' })
  expect(probe.card).not.toHaveBeenCalled(); expect(probe.driver).not.toHaveBeenCalled()
})

describe('구형 카드', () => {
  it.each(['5.0', '7.0', '7.4'])('연산 버전 %s은 드라이버 12.6부터 cu126을 쓴다', async (version) => {
    for (const driver of ['12.6', '13.0', '13.2']) {
      for (const previous of [undefined, 'cpu', 'cu126', 'cu132'] as const) expect(await plan(card(version), cuda(driver), { previous })).toEqual({ variant: 'cu126' })
    }
    expect(await plan(card(version), cuda('12.6'), { chosen: 'gpu' })).toEqual({ variant: 'cu126' })
  })

  it('드라이버가 12.6보다 낮으면 깔린 것과 상관없이 CPU로 하고 이유를 싣고 GPU를 고른 기록을 지운다', async () => {
    for (const previous of [undefined, 'cpu', 'cu126', 'cu132'] as const) expect(await plan(legacy, cuda('12.5'), { previous, gpuInstallUsable: true })).toEqual(OLD_DRIVER)
    expect(await plan(legacy, cuda('12.5'), { chosen: 'gpu' })).toEqual({ ...OLD_DRIVER, forgetChoice: true })
  })

  it.each(['unknown', 'missing'] as const)('드라이버를 읽지 못하면(%s) 전에 cu126이었거나 GPU를 골랐을 때만 cu126을 쓴다', async (driver) => {
    expect(await plan(legacy, driver, { previous: 'cu126' })).toEqual({ variant: 'cu126' })
    expect(await plan(legacy, driver, { previous: 'cpu', chosen: 'gpu' })).toEqual({ variant: 'cu126' })
    for (const previous of [undefined, 'cpu', 'cu132'] as const) expect(await plan(legacy, driver, { previous })).toEqual({ variant: 'cpu' })
  })

  it('CPU로 전환해 둔 PC는 드라이버와 상관없이 CPU로 계산하는 상태를 유지한다', async () => {
    const cpu = { device: 'cpu', chosen: 'gpu' } as const
    for (const driver of [cuda('12.5'), cuda('13.0'), 'unknown'] as const) {
      expect(await plan(legacy, driver, { ...cpu, previous: 'cu132', gpuInstallUsable: true })).toEqual({ variant: 'cu132', reinstallForGpu: true })
      expect(await plan(legacy, driver, { ...cpu, previous: 'cu126', gpuInstallUsable: true })).toEqual({ variant: 'cu126' })
      expect(await plan(legacy, driver, { ...cpu, previous: 'cu126' })).toEqual({ variant: 'cu126' })
      for (const previous of [undefined, 'cpu', 'cu132'] as const) {
        expect(await plan(legacy, driver, { ...cpu, previous })).toEqual({ variant: 'cpu', whenReady: { device: 'auto', choice: 'cpu' } })
      }
    }
  })
})

describe('지원하지 않는 카드', () => {
  it.each(['cu126', 'cu132'] as const)('쓸 만한 %s은 그대로 두고 장치만 CPU로 바꾸며 알린다', async (previous) => {
    const installed = { previous, gpuInstallUsable: true }
    expect(await plan(card('4.9'), cuda('13.0'), installed)).toEqual({ variant: previous, movedToCpu: CARD, whenReady: { device: 'cpu' } })
    expect(await plan(unsupported, cuda('13.0'), { ...installed, device: 'cpu' })).toEqual({ variant: previous })
    expect(await plan(unsupported, cuda('13.0'), { ...installed, device: 'cpu', chosen: 'gpu' })).toEqual({ variant: previous, forgetChoice: true })
  })
  it('쓸 만한 GPU용이 없으면 CPU용으로 하고 이유를 싣는다', async () => {
    const reason = { variant: 'cpu', cpuReason: { cause: 'unsupported', card: CARD }, whenReady: { device: 'auto' } }
    expect(await plan(unsupported, cuda('13.2'), { previous: 'cu126', device: 'cpu' })).toEqual(reason)
    expect(await plan(unsupported, cuda('13.2'), { previous: 'cpu', gpuInstallUsable: true, chosen: 'gpu' })).toEqual({ ...reason, forgetChoice: true })
  })
})

describe('최신 카드와 읽지 못한 카드', () => {
  it.each([['최신', modern], ['모르는', unknown]])('%s 카드는 드라이버 13.2부터 cu132, 아니면 CPU다', async (_name, found) => {
    for (const driver of ['13.2', '14.0']) expect(await plan(found, cuda(driver), { previous: 'cpu' })).toEqual({ variant: 'cu132' })
    for (const driver of ['12.6', '13.1']) expect(await plan(found, cuda(driver), { previous: 'cu132' })).toEqual({ variant: 'cpu' })
    expect(await plan(found, 'missing', { previous: 'cu132' })).toEqual({ variant: 'cpu' })
    for (const previous of ['cpu', 'cu132'] as const) expect(await plan(found, 'unknown', { previous })).toEqual({ variant: previous })
    expect(await plan(found, 'unknown')).toEqual({ variant: 'cpu' })
    expect(await plan(found, 'missing', { chosen: 'gpu', previous: 'cpu' })).toEqual({ variant: 'cu132' })
    expect(await plan(found, 'missing', { previous: 'cu132', device: 'cpu' })).toEqual({ variant: 'cu132' })
    expect(await plan(found, cuda('12.6'), { previous: 'cpu', device: 'cpu' })).toEqual({ variant: 'cpu' })
  })

  it('경계 7.5부터 최신 카드다', async () => {
    expect(await plan(card('7.5'), cuda('13.2'), { previous: 'cu126' })).toEqual({ variant: 'cu132' })
  })

  it('카드를 읽지 못해도 전에 cu126이었으면 nvidia-smi가 없을 때만 CPU로 한다', async () => {
    for (const driver of [cuda('12.5'), cuda('13.0'), cuda('13.2'), 'unknown'] as const) expect(await plan(unknown, driver, { previous: 'cu126' })).toEqual({ variant: 'cu126' })
    expect(await plan(unknown, 'missing', { previous: 'cu126' })).toEqual({ variant: 'cpu' })
    expect(await plan(unknown, 'missing', { previous: 'cu126', chosen: 'gpu' })).toEqual({ variant: 'cu126' })
  })

  it('최신 카드로 바꿨는데 CPU로 전환해 둔 cu126이 깔려 있으면 다시 받지 않고 안 맞는다고 알린다', async () => {
    for (const chosen of [undefined, 'gpu'] as const) {
      expect(await plan(modern, cuda('13.2'), { previous: 'cu126', device: 'cpu', chosen })).toEqual({ variant: 'cu126', reinstallForGpu: true })
    }
  })
})

it('GPU를 고를 때 지원하지 않는 카드와 오래된 드라이버를 구분해 거부하고, 읽지 못하면 막지 않는다', async () => {
  const refusal = (found: GpuCard, driver: GpuDriver) => gpuRefusal({ card: async () => found, driver: async () => driver })
  expect(await refusal(unsupported, cuda('12.5'))).toBe('unsupported-gpu')
  expect(await refusal(legacy, cuda('12.5'))).toBe('old-driver')
  for (const driver of [cuda('12.6'), 'unknown', 'missing'] as const) expect(await refusal(legacy, driver)).toBeNull()
  expect(await refusal(modern, cuda('12.5'))).toBeNull()
  expect(await refusal(unknown, cuda('12.5'))).toBeNull()
})

it('기록을 읽을 때 예전 값 cu132는 GPU를 고른 것으로 본다', () => {
  expect(['cu132', 'gpu', 'cpu', 'default'].map((variant) => recordedWindowsChoice({ format: 1, variant }))).toEqual(['gpu', 'gpu', 'cpu', undefined])
  expect(['cu132', 'cu126', 'cpu', 'default'].map((variant) => recordedWindowsVariant({ variant }))).toEqual(['cu132', 'cu126', 'cpu', undefined])
  expect(recordedWindowsChoice(null)).toBeUndefined(); expect(recordedWindowsVariant(null)).toBeUndefined()
  expect(['cu132', 'cu126', 'cpu'].map((variant) => gpuInstallMatches({ variant, lockHash: 'a' }, 'a'))).toEqual([true, true, false])
  expect(gpuInstallMatches({ variant: 'cu126', lockHash: 'a' }, 'b')).toBe(false)
})
