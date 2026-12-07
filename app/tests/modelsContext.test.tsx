import { afterEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const sidecar = vi.hoisted(() => ({ value: { status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 'a' } as { status: string; baseUrl?: string; token?: string } }))
// 목록 읽기를 테스트가 끝내는 순서대로 끝낸다
const reads = vi.hoisted(() => ({ pending: [] as Array<{ resolve: (models: unknown[]) => void; reject: (reason: unknown) => void }> }))
vi.mock('@/lib/sidecarContext', () => ({ useSidecar: () => sidecar.value }))
vi.mock('@/lib/api', async (original) => ({ ...await original<typeof import('@/lib/api')>(), createApi: () => ({ listModels: () => new Promise((resolve, reject) => { reads.pending.push({ resolve, reject }) }) }) }))
import { ModelsProvider, type RefreshResult } from '@/lib/modelsContext'
import { ApiError } from '@/lib/api'

type Value = { models: unknown[] | null; error: string | null; revision: number; refresh: () => Promise<RefreshResult>; pullJobs: Record<string, string>; setPullJob: (modelId: string, jobId: string) => void; forgetPullJob: (modelId: string, jobId: string) => void }
let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined; reads.pending = []; sidecar.value = { status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 'a' } })
const value = () => (harness!.tree as ReactElement<{ value: Value }>).props.value
async function settle(): Promise<void> { for (let i = 0; i < 10; i += 1) await harness!.flush() }

it('처리 엔진에 다시 연결한 뒤 예전 연결의 받기 작업 기록이 늦게 와도 새 연결의 표를 덮지 않는다', async () => {
  harness = new HookHarness(() => ModelsProvider({ children: null }))
  await harness.flush()
  const stale = value().setPullJob
  sidecar.value = { status: 'ready', baseUrl: 'http://127.0.0.1:2', token: 'b' }
  harness.rerender(); await harness.flush()
  value().setPullJob('htdemucs', 'new-job'); await harness.flush()
  expect(value().pullJobs).toEqual({ htdemucs: 'new-job' })
  stale('melband-roformer', 'old-job'); await harness.flush()
  expect(value().pullJobs).toEqual({ htdemucs: 'new-job' })
})

it('표에서 작업을 지우는 것은 그 모델 칸이 아직 그 작업일 때만이다', async () => {
  sidecar.value = { status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 'a' }
  harness = new HookHarness(() => ModelsProvider({ children: null }))
  await harness.flush()
  value().setPullJob('rmvpe', 'job-1'); value().setPullJob('htdemucs', 'job-2'); await harness.flush()
  value().forgetPullJob('rmvpe', 'other'); await harness.flush()
  expect(value().pullJobs).toEqual({ rmvpe: 'job-1', htdemucs: 'job-2' })
  value().forgetPullJob('rmvpe', 'job-1'); await harness.flush()
  expect(value().pullJobs).toEqual({ htdemucs: 'job-2' })
})

it('더 새 읽기에 밀린 목록 읽기는 실패로 끝나지 않고 그 새 읽기의 결과(성공·실패)를 따른다', async () => {
  harness = new HookHarness(() => ModelsProvider({ children: null }))
  await settle()
  reads.pending.shift()!.resolve([]); await settle()
  const outcome = (promise: Promise<RefreshResult>) => { const box: { value?: RefreshResult } = {}; void promise.then((value) => { box.value = value }); return box }
  // 앞 읽기가 먼저 성공해도 밀렸으니 뒤 읽기를 기다려 그 결과를 따른다
  const first = outcome(value().refresh()); const second = outcome(value().refresh())
  const [a, b] = reads.pending.splice(0)
  a.resolve([{ id: 'old' }]); await settle()
  expect(first.value).toBeUndefined()
  b.resolve([{ id: 'new' }]); await settle()
  expect(second.value).toBe('ok'); expect(first.value).toBe('ok')
  expect(value().models).toEqual([{ id: 'new' }])
  // 뒤 읽기가 실패하면 앞 읽기도 실패다
  const third = outcome(value().refresh()); const fourth = outcome(value().refresh())
  const [c, d] = reads.pending.splice(0)
  d.reject(new Error('x')); await settle()
  c.resolve([{ id: 'late' }]); await settle()
  expect(fourth.value).toBe('failed'); expect(third.value).toBe('failed')
  expect(value().models).toEqual([{ id: 'new' }])
})

it('이어 받을 새 읽기 없이 버려진 읽기(처리 엔진 다시 연결)는 stale이다', async () => {
  harness = new HookHarness(() => ModelsProvider({ children: null }))
  await settle()
  reads.pending.shift()!.resolve([]); await settle()
  let result: RefreshResult | undefined
  void value().refresh().then((value) => { result = value })
  const old = reads.pending.shift()!
  sidecar.value = { status: 'ready', baseUrl: 'http://127.0.0.1:2', token: 'b' }
  harness.rerender(); await settle()
  old.resolve([{ id: 'old' }]); await settle()
  expect(result).toBe('stale')
})

it('다시 연결 전에 만든 옛 refresh가 늦게 불려도 읽지 않고(stale) 새 연결의 진행 중 읽기를 밀어내지 않는다', async () => {
  harness = new HookHarness(() => ModelsProvider({ children: null }))
  await settle()
  reads.pending.shift()!.resolve([]); await settle()
  const old = value().refresh
  sidecar.value = { status: 'ready', baseUrl: 'http://127.0.0.1:2', token: 'b' }
  harness.rerender(); await settle()
  expect(reads.pending).toHaveLength(1)
  let result: RefreshResult | undefined
  void old().then((value) => { result = value }); await settle()
  expect(result).toBe('stale')
  expect(reads.pending).toHaveLength(1)
  reads.pending.shift()!.resolve([{ id: 'new' }]); await settle()
  expect(value().models).toEqual([{ id: 'new' }])
})

it('Provider가 언마운트되면 진행 중이던 읽기는 stale로 끝난다', async () => {
  harness = new HookHarness(() => ModelsProvider({ children: null }))
  await settle()
  reads.pending.shift()!.resolve([]); await settle()
  let result: RefreshResult | undefined
  void value().refresh().then((value) => { result = value })
  const pending = reads.pending.shift()!
  harness.unmount(); harness = undefined
  pending.resolve([{ id: 'late' }])
  for (let i = 0; i < 10; i += 1) await Promise.resolve()
  expect(result).toBe('stale')
})

it('목록 읽기가 실패하면 이전 목록·revision은 남기고 오류 문구를 둔다(처리 엔진 오류는 그 메시지, 그 밖은 기본 문구)', async () => {
  harness = new HookHarness(() => ModelsProvider({ children: null }))
  await settle()
  reads.pending.shift()!.resolve([{ id: 'kept' }]); await settle()
  expect(value().revision).toBe(1)
  void value().refresh()
  reads.pending.shift()!.reject(new ApiError(503, '처리 엔진이 바쁩니다.', [], null)); await settle()
  expect(value().models).toEqual([{ id: 'kept' }])
  expect(value().revision).toBe(1)
  expect(value().error).toBe('처리 엔진이 바쁩니다.')
  void value().refresh()
  reads.pending.shift()!.reject(new Error('x')); await settle()
  expect(value().models).toEqual([{ id: 'kept' }])
  expect(value().revision).toBe(1)
  expect(value().error).toBe('모델 목록을 불러올 수 없습니다.')
})
