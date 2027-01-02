import { afterEach, expect, it, vi } from 'vitest'
import type { JobSnapshot, Song } from '@/lib/api'
import { HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { useTimingRevision } from '@/features/editor/useTimingRevision'
import { snapshot, songOf } from './fixtures'

let harness: HookHarness | undefined
let revision: string | null = null
let song: Song
let streamed: JobSnapshot | null
afterEach(() => { harness?.unmount(); harness = undefined })

async function show(kind: 'make' | 'prepare' | 'export', id: string, status: JobSnapshot['status']): Promise<string | null> {
  const last = snapshot({ id, kind, status })
  const active = status === 'queued' || status === 'running'
  song = songOf({ job: active ? { job_id: id, kind, status } : null, last_job: last })
  streamed = last
  if (harness) harness.rerender()
  else harness = new HookHarness(() => { revision = useTimingRevision(song, streamed); return null })
  await harness.flush()
  return revision
}

it('만든 뒤 내보내는 동안과 내보낸 뒤에도 값이 그대로다', async () => {
  const made = await show('make', 'made', 'done')
  expect(made).not.toBeNull()
  expect(await show('export', 'out', 'queued')).toBe(made)
  expect(await show('export', 'out', 'running')).toBe(made)
  expect(await show('export', 'out', 'done')).toBe(made)
})

it.each((['make', 'prepare'] as const).flatMap((kind) => (['done', 'failed', 'cancelled'] as const).map((end) => [kind, end] as const)))('%s 작업이 도는 동안과 %s로 끝난 뒤의 값은 앞선 값과 다르다', async (kind, end) => {
  const made = await show('make', 'made', 'done')
  const running = await show(kind, 'again', 'running')
  const ended = await show(kind, 'again', end)
  expect(new Set([made, running, ended]).size).toBe(3)
})

it('내보내기만 끝난 곡도 다시 만드는 동안에는 값이 달라진다', async () => {
  const exported = await show('export', 'out', 'done')
  expect(await show('make', 'made', 'running')).not.toBe(exported)
})
