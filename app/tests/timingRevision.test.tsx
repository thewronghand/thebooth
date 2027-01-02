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

it.each(['make', 'prepare'] as const)('%s 작업이 도는 동안은 비우고 끝나면 새 값이 된다', async (kind) => {
  const made = await show('make', 'made', 'done')
  expect(await show(kind, 'again', 'running')).toBeNull()
  const again = await show(kind, 'again', 'done')
  expect(again).not.toBeNull()
  expect(again).not.toBe(made)
})
