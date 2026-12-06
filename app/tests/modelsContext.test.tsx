import { afterEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const sidecar = vi.hoisted(() => ({ value: { status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 'a' } as { status: string; baseUrl?: string; token?: string } }))
vi.mock('@/lib/sidecarContext', () => ({ useSidecar: () => sidecar.value }))
vi.mock('@/lib/api', async (original) => ({ ...await original<typeof import('@/lib/api')>(), createApi: () => ({ listModels: async () => [] }) }))
import { ModelsProvider } from '@/lib/modelsContext'

type Value = { pullJobs: Record<string, string>; setPullJob: (modelId: string, jobId: string) => void; forgetPullJob: (modelId: string, jobId: string) => void }
let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined })
const value = () => (harness!.tree as ReactElement<{ value: Value }>).props.value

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
