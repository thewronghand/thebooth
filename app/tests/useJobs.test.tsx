import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { JobEventsState } from '@/lib/jobEvents'
import { HookHarness } from './hookHarness'
import { snapshot } from './fixtures'

const store = vi.hoisted(() => ({
  states: new Map<string, JobEventsState>(),
  listeners: new Map<string, Set<() => void>>(),
  subscribed: [] as string[],
  released: [] as string[],
  empty: { snapshot: null, lastSequence: 0, error: null } as JobEventsState
}))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/sidecarContext', () => ({ useSidecar: () => ({ status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 't' }) }))
vi.mock('@/lib/jobStream', () => ({
  getJobStreamState: (_baseUrl: string, _token: string, id: string) => store.states.get(id) ?? store.empty,
  subscribeJobStream: (_baseUrl: string, _token: string, id: string, listener: () => void) => {
    store.subscribed.push(id)
    const set = store.listeners.get(id) ?? new Set()
    set.add(listener); store.listeners.set(id, set)
    return () => { store.released.push(id); set.delete(listener) }
  }
}))
import { useJobs } from '@/hooks/useJobs'

let harness: HookHarness | undefined
beforeEach(() => { store.states.clear(); store.listeners.clear(); store.subscribed = []; store.released = [] })
afterEach(() => { harness?.unmount(); harness = undefined })

function emit(id: string, state: JobEventsState): void {
  store.states.set(id, state)
  for (const listener of store.listeners.get(id) ?? []) listener()
}

it('여러 작업을 한 번씩 구독하고, 상태가 그대로면 같은 객체를, 하나라도 바뀌면 새 객체를 돌려준다', async () => {
  let ids = ['b', 'a', 'a']
  const seen: Array<Readonly<Record<string, JobEventsState>>> = []
  harness = new HookHarness(() => { seen.push(useJobs(ids)); return null })
  await harness.flush()
  expect(store.subscribed.sort()).toEqual(['a', 'b'])
  const first = seen.at(-1)!
  expect(Object.keys(first).sort()).toEqual(['a', 'b'])
  harness.rerender(); await harness.flush()
  expect(seen.at(-1)).toBe(first)
  const running: JobEventsState = { snapshot: snapshot({ id: 'a', kind: 'pull', status: 'running' }), lastSequence: 1, error: null }
  emit('a', running); await harness.flush()
  expect(seen.at(-1)).not.toBe(first)
  expect(seen.at(-1)!.a).toBe(running); expect(seen.at(-1)!.b).toBe(first.b)
  ids = ['a']; harness.rerender(); await harness.flush()
  expect(Object.keys(seen.at(-1)!)).toEqual(['a'])
  expect(store.listeners.get('b')?.size ?? 0).toBe(0)
  harness.unmount(); harness = undefined
  expect(store.listeners.get('a')?.size ?? 0).toBe(0)
})

it('받는 중인 작업 A가 있을 때 B가 더해지거나 빠져도 A의 구독(연결)과 상태는 그대로다', async () => {
  let ids = ['a']
  const seen: Array<Readonly<Record<string, JobEventsState>>> = []
  harness = new HookHarness(() => { seen.push(useJobs(ids)); return null })
  await harness.flush()
  const running: JobEventsState = { snapshot: snapshot({ id: 'a', kind: 'pull', status: 'running', progress: 0.4 }), lastSequence: 3, error: null }
  emit('a', running); await harness.flush()
  ids = ['a', 'b']; harness.rerender(); await harness.flush()
  expect(store.subscribed).toEqual(['a', 'b'])
  expect(store.released).toEqual([])
  expect(seen.at(-1)!.a).toBe(running)
  const b: JobEventsState = { snapshot: snapshot({ id: 'b', kind: 'pull', status: 'queued' }), lastSequence: 1, error: null }
  emit('b', b); await harness.flush()
  expect(seen.at(-1)!.b).toBe(b)
  ids = ['a']; harness.rerender(); await harness.flush()
  expect(store.released).toEqual(['b'])
  expect(store.subscribed).toEqual(['a', 'b'])
  expect(seen.at(-1)!.a).toBe(running)
  const later: JobEventsState = { ...running, lastSequence: 4 }
  emit('a', later); await harness.flush()
  expect(seen.at(-1)!.a).toBe(later)
})
