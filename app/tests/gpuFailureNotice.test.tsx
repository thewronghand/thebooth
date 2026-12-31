import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeReconfigureResult, RuntimeState, SidecarState } from '@shared/ipc'
import type { GpuFailure } from '@/lib/api'
import { findElement, HookHarness } from './hookHarness'

const mocks = vi.hoisted(() => ({ sidecar: {} as unknown, runtime: {} as unknown, toast: vi.fn(), count: 0 }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/sidecarContext', () => ({ useSidecar: () => mocks.sidecar as SidecarState }))
vi.mock('@/lib/runtimeContext', () => ({ useRuntime: () => mocks.runtime as RuntimeState }))
vi.mock('@/components/ownedToast', () => ({ showOwnedToast: mocks.toast }))
import { GpuFailureModal, SWITCH_AFTER_PRACTICE, SWITCH_FAILED } from '@/features/gpu/GpuFailureModal'
import { GpuFailureNotice } from '@/features/gpu/GpuFailureNotice'
import { RUNTIME_BUSY } from '@/features/prepare/RuntimeSetting'
import { holdEngine } from '@/lib/engineWrites'
import { announceGpuFailure } from '@/lib/gpuFailures'

const URL_NOW = 'http://127.0.0.1:1'
const bridge = {
  recoverSidecar: vi.fn<(baseUrl: string) => Promise<RuntimeReconfigureResult>>(),
  changeRuntimeDevice: vi.fn<(device: string) => Promise<RuntimeReconfigureResult>>()
}
const ticks = new Map<number, () => void>()
let practicing = false
let notice: HookHarness | undefined
let modal: HookHarness | undefined

function text(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(text).join('')
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (typeof node === 'object' && node !== null && 'props' in node) return text((node.props as { children?: ReactNode }).children)
  return ''
}
function failureOf(changes: Partial<GpuFailure> = {}): GpuFailure {
  return { kind: 'gpu', cause: 'other', code: 719, name: 'NVIDIA GeForce GTX 1060', memory_bytes: 6 * 2 ** 30, driver: '560.94', restart: false, ...changes }
}
beforeEach(() => {
  mocks.sidecar = { status: 'ready', baseUrl: URL_NOW, token: 't' }
  mocks.runtime = { status: 'ready', variant: 'cu132' }
  mocks.toast.mockReset()
  bridge.recoverSidecar.mockReset().mockResolvedValue({ ok: true })
  bridge.changeRuntimeDevice.mockReset().mockResolvedValue({ ok: true })
  practicing = false
  ticks.clear()
  let next = 0
  vi.stubGlobal('window', { thebooth: bridge })
  vi.stubGlobal('document', { querySelector: (selector: string) => selector === '[data-hearing]' && practicing ? {} : null })
  vi.stubGlobal('setInterval', (callback: () => void) => { next += 1; ticks.set(next, callback); return next })
  vi.stubGlobal('clearInterval', (id: number) => { ticks.delete(id) })
})
afterEach(() => { notice?.unmount(); modal?.unmount(); notice = modal = undefined; vi.unstubAllGlobals() })

async function tick(): Promise<void> {
  for (const callback of [...ticks.values()]) callback()
  for (let turn = 0; turn < 5; turn += 1) await notice!.flush()
}
async function mountNotice(): Promise<void> { notice = new HookHarness(() => GpuFailureNotice()); await notice.flush() }
async function fail(changes: Partial<GpuFailure> = {}): Promise<GpuFailure> {
  const failure = failureOf(changes)
  mocks.count += 1
  announceGpuFailure({ baseUrl: URL_NOW, jobId: `job-${mocks.count}`, failure })
  await notice!.flush()
  return failure
}
async function mountModal(failure: GpuFailure, onClose = vi.fn()): Promise<ReturnType<typeof vi.fn>> {
  modal = new HookHarness(() => GpuFailureModal({ failure, onClose })); await modal.flush()
  return onClose
}
const dialog = () => findElement(modal!.tree, (item) => item.type === Modal)!
const switchButton = () => findElement(dialog().props.footer as ReactNode, (item) => item.props.children === 'CPU로 전환')
async function pressSwitch(): Promise<void> { (switchButton()!.props.onClick as () => void)(); for (let turn = 0; turn < 5; turn += 1) await modal!.flush() }
const alertText = () => { const found = findElement(modal!.tree, (item) => item.props.role === 'alert'); return found ? text(found) : null }

describe('그래픽카드 오류 토스트', () => {
  it('한 번 띄우고, 자세히 보기를 누르면 그 오류의 창을 연다', async () => {
    await mountNotice()
    const failure = await fail()
    await tick(); await tick()
    expect(mocks.toast).toHaveBeenCalledOnce()
    const toast = mocks.toast.mock.calls[0][0] as { message: string; duration?: number; actions: { label: string; onClick: () => void }[] }
    expect(toast.message).toBe('그래픽카드 오류로 처리하지 못했어요')
    expect(toast.duration ?? Infinity).toBe(Infinity)
    expect(toast.actions.map(({ label }) => label)).toEqual(['자세히 보기'])
    toast.actions[0].onClick(); await notice!.flush()
    expect(findElement(notice!.tree, (item) => item.type === GpuFailureModal)?.props.failure).toBe(failure)
    expect(bridge.recoverSidecar).not.toHaveBeenCalled()
  })

  it('창을 연 동안 다른 작업도 실패했어도, CPU로 바꿨으면 다시 알리지 않는다', async () => {
    await mountNotice()
    await fail(); await tick()
    const toast = mocks.toast.mock.calls[0][0] as { actions: { onClick: () => void }[] }
    toast.actions[0].onClick(); await notice!.flush()
    await fail(); await tick()
    mocks.runtime = { status: 'ready', variant: 'cu132', device: 'cpu' }
    const modalProps = findElement(notice!.tree, (item) => item.type === GpuFailureModal)!.props
    ;(modalProps.onClose as () => void)(); notice!.rerender(); await notice!.flush(); await tick()
    expect(mocks.toast).toHaveBeenCalledOnce()
  })

  it('연습 중에는 알림도 재시작도 미루고, 끝난 뒤 한다', async () => {
    await mountNotice()
    practicing = true
    await fail({ restart: true }); await tick()
    expect(mocks.toast).not.toHaveBeenCalled(); expect(bridge.recoverSidecar).not.toHaveBeenCalled()
    practicing = false
    await tick()
    expect(mocks.toast).toHaveBeenCalledOnce(); expect(bridge.recoverSidecar).toHaveBeenCalledOnce()
  })
})

describe('다시 시작해야 하는 오류', () => {
  it('저장 중이거나 남은 작업이 있으면 미루고, 비면 한 번 다시 시작한다', async () => {
    bridge.recoverSidecar.mockResolvedValueOnce({ ok: false, reason: 'busy' })
    await mountNotice()
    const release = holdEngine()
    await fail({ restart: true }); await tick()
    expect(bridge.recoverSidecar).not.toHaveBeenCalled()
    release()
    await tick(); await tick()
    expect(bridge.recoverSidecar.mock.calls).toEqual([[URL_NOW], [URL_NOW]])
    await tick()
    expect(bridge.recoverSidecar).toHaveBeenCalledTimes(2)
  })

  it('그 사이 엔진이 이미 바뀌었으면 다시 시작하지 않는다', async () => {
    await mountNotice()
    await fail({ restart: true })
    mocks.sidecar = { status: 'ready', baseUrl: 'http://127.0.0.1:2', token: 'n' }
    notice!.rerender(); await notice!.flush(); await tick()
    expect(bridge.recoverSidecar).not.toHaveBeenCalled()
  })
})

describe('그래픽카드 오류 창', () => {
  it.each([
    ['unsupported', '이 그래픽카드는 지금 쓰는 GPU 처리 방식을 지원하지 않아요.', 'CPU로 전환하면 계속 쓸 수 있어요. 처리 시간은 더 길어져요.'],
    ['memory', '그래픽카드 메모리가 모자라요.', '그래픽카드를 쓰는 다른 프로그램을 닫고 다시 해 보세요. 그래도 안 되면 CPU로 전환해 주세요.'],
    ['other', '그래픽카드에서 계산하던 중 오류가 났어요.', '다시 해 보고, 같은 오류가 반복되면 CPU로 전환해 주세요.']
  ] as const)('%s 원인과 해결 방법, 기기 정보를 보인다', async (cause, reason, fix) => {
    await mountModal(failureOf({ cause }))
    const shown = text(dialog().props.children as ReactNode)
    for (const part of [reason, fix, 'NVIDIA GeForce GTX 1060', '6GB', '560.94', '719']) expect(shown).toContain(part)
  })

  it('모르는 정보는 확인하지 못함으로 보인다', async () => {
    await mountModal(failureOf({ name: null, memory_bytes: null, driver: null, code: null }))
    expect(text(dialog().props.children as ReactNode).split('확인하지 못함')).toHaveLength(5)
  })

  it('CPU로 전환하면 저장이 끝나길 기다렸다가 바꾸고 닫는다', async () => {
    const onClose = await mountModal(failureOf())
    const release = holdEngine()
    await pressSwitch()
    expect(bridge.changeRuntimeDevice).not.toHaveBeenCalled()
    release(); for (let turn = 0; turn < 5; turn += 1) await modal!.flush()
    expect(bridge.changeRuntimeDevice).toHaveBeenCalledWith('cpu')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('진행 중인 작업·연습·실패는 이유를 보이고 창을 남긴다', async () => {
    bridge.changeRuntimeDevice.mockResolvedValueOnce({ ok: false, reason: 'busy' }).mockRejectedValueOnce(new Error('저장 실패'))
    const onClose = await mountModal(failureOf())
    await pressSwitch(); expect(alertText()).toBe(RUNTIME_BUSY)
    await pressSwitch(); expect(alertText()).toBe(SWITCH_FAILED)
    practicing = true
    await pressSwitch(); expect(alertText()).toBe(SWITCH_AFTER_PRACTICE)
    expect(bridge.changeRuntimeDevice).toHaveBeenCalledTimes(2)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('이미 CPU로 쓰고 있으면 전환 버튼을 두지 않는다', async () => {
    mocks.runtime = { status: 'ready', variant: 'cu132', device: 'cpu' }
    await mountModal(failureOf())
    expect(switchButton()).toBeUndefined()
  })
})
