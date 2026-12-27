import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { RunningMakeGuard } from '@/features/editor/RunningMakeGuard'
import { createLeaveGuards, type LeaveDecision } from '@/features/editor/leaveGuards'

let harness: HookHarness | undefined
let job: string | null
let onCancel: Mock<(job: string) => void>
let guards: ReturnType<typeof createLeaveGuards>

async function mount(): Promise<HookHarness> {
  harness = new HookHarness(() => RunningMakeGuard({ job, registerLeaveGuard: guards.register, onCancel }))
  await harness.flush()
  return harness
}
async function flush(): Promise<void> { for (let i = 0; i < 3; i += 1) await harness!.flush() }
function dialog() { return findElement(harness!.tree, (item) => item.type === Modal)! }
function answer(label: string): void { (findElement(dialog().props.footer as ReactNode, (item) => item.props.children === label)!.props.onClick as () => void)() }
async function change(next: string | null): Promise<void> { job = next; harness!.rerender(); await flush() }

beforeEach(() => { job = 'make-1'; onCancel = vi.fn(); guards = createLeaveGuards() })
afterEach(() => { harness?.unmount(); harness = undefined })

describe('떠나기 확인 체인', () => {
  it('묻기 전에 모든 가드의 막힘을 먼저 보고, 하나라도 막히면 아무것도 묻지 않는다', async () => {
    const first = vi.fn(async (): Promise<LeaveDecision> => true)
    const last = vi.fn(async (): Promise<LeaveDecision> => true)
    guards.register({ ask: first })
    const blocked = vi.fn((): string | null => '요청을 처리하는 중이에요.')
    guards.register({ blocked, ask: async () => true })
    await expect(guards.confirm(last)).resolves.toEqual({ blocked: '요청을 처리하는 중이에요.' })
    expect(first).not.toHaveBeenCalled()
    expect(last).not.toHaveBeenCalled()
    blocked.mockReturnValue(null)
    await expect(guards.confirm(last)).resolves.toBe(true)
    expect(first).toHaveBeenCalledOnce()
  })
})

describe('만들기 진행 중 떠나기 확인', () => {
  it('확인 창이 떠 있는 동안 만들기가 끝나면 창을 닫고 떠나지 않으며 취소도 보내지 않는다', async () => {
    await mount()
    const decision = guards.confirm(); await flush()
    expect(dialog().props.open).toBe(true)
    expect(dialog().props.title).toBe('만들기 진행 중')
    await change(null)
    expect(dialog().props.open).toBe(false)
    await expect(decision).resolves.toBe(false)
    expect(onCancel).not.toHaveBeenCalled()
  })

  it.each([
    ['물었던 작업이 아직 돌고 있으면 그 작업만 취소한다', 'make-1', ['make-1']],
    ['뒤 확인을 기다리는 사이 물었던 작업이 끝났으면 취소하지 않는다', null, []],
    ['뒤 확인을 기다리는 사이 다른 작업으로 바뀌었으면 취소하지 않는다', 'make-2', []]
  ] as const)('만들기 취소하고 이동을 골랐을 때 %s', async (_, after, cancelled) => {
    let release!: () => void
    await mount()
    guards.register({ ask: () => new Promise<LeaveDecision>((resolve) => { release = () => resolve(true) }) })
    const decision = guards.confirm(); await flush()
    answer('만들기 취소하고 이동'); await flush()
    expect(onCancel).not.toHaveBeenCalled()
    await change(after)
    release()
    await expect(decision).resolves.toBe(true)
    expect(onCancel.mock.calls.map(([id]) => id)).toEqual(cancelled)
  })

  it('만들기가 도는 동안은 창 닫기를 가로채도록 체인에 알리고, 끝나면 풀며 바뀔 때마다 알린다', async () => {
    const changes = vi.fn(); guards.subscribe(changes)
    job = null
    await mount()
    expect(guards.unsaved()).toBe(false)
    changes.mockClear()
    await change('make-1')
    expect(guards.unsaved()).toBe(true)
    expect(changes).toHaveBeenCalled()
    changes.mockClear()
    await change(null)
    expect(guards.unsaved()).toBe(false)
    expect(changes).toHaveBeenCalled()
  })
})
