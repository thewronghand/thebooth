import { afterEach, expect, it, vi } from 'vitest'
import type { SidecarState } from '@shared/ipc'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (original) => { const harness = await import('./hookHarness'); return { ...await original<typeof import('react')>(), ...harness } })
import { SidecarProvider, type SubscribeSidecar } from '@/lib/sidecarContext'

let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

const ready: SidecarState = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }

async function mount(initial: SidecarState | null) {
  let push!: (state: SidecarState) => void
  let resolveInitial!: (state: SidecarState) => void
  const pending = new Promise<SidecarState>((resolve) => { resolveInitial = resolve })
  const unsubscribed = vi.fn()
  vi.stubGlobal('window', { thebooth: { onSidecar: vi.fn((callback: (state: SidecarState) => void) => { push = callback; return unsubscribed }), getSidecar: vi.fn(() => pending) } })
  harness = new HookHarness(() => SidecarProvider({ children: null }))
  await harness.flush()
  const subscribe = findElement(harness.tree, (item) => typeof item.props.value === 'function')!.props.value as SubscribeSidecar
  const rendered = () => findElement(harness!.tree, (item) => typeof item.props.value === 'object' && item.props.value !== null)!.props.value as SidecarState
  const seen: Array<{ next: SidecarState; rendered: SidecarState }> = []
  const unsubscribe = subscribe((next) => seen.push({ next, rendered: rendered() }))
  if (initial) { resolveInitial(initial); await harness.flush() }
  return { push: (state: SidecarState) => push(state), seen, unsubscribe, unsubscribed, rendered }
}

it('처리 엔진 상태가 바뀌면 다시 그리기 전에 구독자에게 바뀐 상태를 알린다(처음 읽은 상태·이후 알림 모두)', async () => {
  const { push, seen, rendered } = await mount(ready)
  expect(seen).toEqual([{ next: ready, rendered: { status: 'starting' } }])
  expect(rendered()).toEqual(ready)
  push({ status: 'starting' })
  expect(seen[1]).toEqual({ next: { status: 'starting' }, rendered: ready })
})

it('해제한 구독자는 더 받지 않고, Provider가 사라지면 처리 엔진 알림 구독을 푼다', async () => {
  const { push, seen, unsubscribe, unsubscribed } = await mount(null)
  unsubscribe()
  push(ready)
  expect(seen).toEqual([])
  harness!.unmount(); harness = undefined
  expect(unsubscribed).toHaveBeenCalledOnce()
})
