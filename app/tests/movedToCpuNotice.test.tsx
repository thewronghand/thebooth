import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RuntimeState } from '@shared/ipc'
import { HookHarness } from './hookHarness'

const mocks = vi.hoisted(() => ({ runtime: {} as unknown, toast: vi.fn() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/runtimeContext', () => ({ useRuntime: () => mocks.runtime as RuntimeState }))
vi.mock('@/components/ownedToast', () => ({ showOwnedToast: mocks.toast }))
import { MovedToCpuNotice } from '@/features/gpu/MovedToCpuNotice'

const moved: RuntimeState = { status: 'ready', variant: 'cu132', device: 'cpu', movedToCpu: 'NVIDIA GeForce GTX 1060' }
const ticks = new Map<number, () => void>()
let practicing = false
let notice: HookHarness
beforeEach(async () => {
  mocks.runtime = { status: 'checking', startedAt: 1 }
  mocks.toast.mockReset()
  practicing = false
  ticks.clear()
  let next = 0
  vi.stubGlobal('document', { querySelector: (selector: string) => selector === '[data-hearing]' && practicing ? {} : null })
  vi.stubGlobal('setInterval', (callback: () => void) => { next += 1; ticks.set(next, callback); return next })
  vi.stubGlobal('clearInterval', (id: number) => { ticks.delete(id) })
  notice = new HookHarness(() => MovedToCpuNotice()); await notice.flush()
})
afterEach(() => { notice.unmount(); vi.unstubAllGlobals() })

async function receive(state: RuntimeState): Promise<void> {
  mocks.runtime = state
  notice.rerender(); await notice.flush()
  for (const callback of [...ticks.values()]) callback()
  await notice.flush()
}

it('CPU로 바꿨으면 카드 이름과 함께 한 번만 알리고, 같은 상태가 다시 와도 거듭 알리지 않는다', async () => {
  await receive({ status: 'ready', variant: 'cu132' })
  expect(mocks.toast).not.toHaveBeenCalled()
  await receive(moved); await receive({ ...moved }); await receive({ ...moved, device: undefined })
  expect(mocks.toast).toHaveBeenCalledOnce()
  expect(mocks.toast.mock.calls[0][0]).toMatchObject({ message: 'NVIDIA GeForce GTX 1060 그래픽카드는 GPU 처리를 지원하지 않아 CPU로 바꿨어요.' })
})

it('GPU로 되돌린 뒤에는 알리지 않는다', async () => {
  await receive({ ...moved, device: undefined })
  expect(mocks.toast).not.toHaveBeenCalled()
})

it('연습 중에는 미루고 끝난 뒤 알린다', async () => {
  practicing = true
  await receive(moved)
  expect(mocks.toast).not.toHaveBeenCalled()
  practicing = false
  await receive(moved)
  expect(mocks.toast).toHaveBeenCalledOnce()
})
