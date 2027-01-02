import { afterEach, expect, it, vi } from 'vitest'
import { HookHarness } from './hookHarness'
import { snapshot, songOf, songSource } from './fixtures'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { useAutoProxy } from '@/features/editor/useAutoProxy'
import type { FfmpegPull } from '@/features/onboarding/useModelPulls'
import type { Song } from '@/lib/api'

const pulling: FfmpegPull = { waiting: true, installed: null }
const missing: FfmpegPull = { waiting: false, installed: null }
const installed: FfmpegPull = { waiting: false, installed: { id: 'pull', at: '2027-01-02T10:00:00Z' } }
const video = songOf({ source: songSource({ video: true }), status: { separation: 'ready', notes: 'ready', alignment: 'none' }, preview_video: 'none' })
const failedAt = (time: string): Song => ({ ...video, last_proxy_job: snapshot({ id: `proxy-${time}`, kind: 'proxy', status: 'failed', created_at: time }) })

let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined })
async function mount(song: Song, ffmpeg: FfmpegPull) {
  const start = vi.fn(async () => true)
  const view = { song, ffmpeg }
  let failed = false
  const mounted = new HookHarness(() => { failed = useAutoProxy(view.song, { visible: true, busy: false, makeOpen: false, ffmpeg: view.ffmpeg, onStartProxy: start }).failed; return null })
  harness = mounted
  await mounted.flush()
  return { start, failed: () => failed, change: async (next: Partial<typeof view>) => { Object.assign(view, next); mounted.rerender(); await mounted.flush() } }
}

it('ffmpeg를 받는 중에는 미리보기를 요청하지도 실패로 보이지도 않고, 설치되면 한 번 만든다', async () => {
  const view = await mount(video, pulling)
  expect(view.start).not.toHaveBeenCalled(); expect(view.failed()).toBe(false)
  await view.change({ ffmpeg: installed })
  expect(view.start).toHaveBeenCalledOnce()
  await view.change({ song: { ...video } })
  expect(view.start).toHaveBeenCalledOnce()
})

it('ffmpeg가 없어 실패한 미리보기는 받는 동안 실패로 보이지 않고, 설치되면 한 번만 다시 만든다', async () => {
  const view = await mount(video, missing)
  expect(view.start).toHaveBeenCalledOnce()
  await view.change({ song: failedAt('2027-01-02T09:00:00Z') })
  expect(view.failed()).toBe(true); expect(view.start).toHaveBeenCalledOnce()
  await view.change({ ffmpeg: pulling })
  expect(view.failed()).toBe(false); expect(view.start).toHaveBeenCalledOnce()
  await view.change({ ffmpeg: installed })
  expect(view.start).toHaveBeenCalledTimes(2)
  await view.change({ song: failedAt('2027-01-02T11:00:00Z') })
  expect(view.failed()).toBe(true); expect(view.start).toHaveBeenCalledTimes(2)
})

it.each([['2027-01-02T09:00:00Z', 1], ['2027-01-02T11:00:00Z', 0]] as const)('다시 열었을 때 %s에 실패한 미리보기는 설치보다 먼저 실패했을 때만 다시 만든다', async (time, calls) => {
  const view = await mount(failedAt(time), installed)
  expect(view.start).toHaveBeenCalledTimes(calls)
})

it('ffmpeg를 받지 못하고 끝나면 지금처럼 한 번 요청한다', async () => {
  const view = await mount(video, pulling)
  await view.change({ ffmpeg: missing })
  expect(view.start).toHaveBeenCalledOnce()
})

it('설치 뒤 만들던 미리보기를 다시 열어 취소하면 저절로 다시 시작하지 않는다', async () => {
  const view = await mount({ ...video, job: { job_id: 'p', kind: 'proxy', status: 'running' } }, installed)
  await view.change({ song: { ...video, last_proxy_job: snapshot({ id: 'p', kind: 'proxy', status: 'cancelled', created_at: '2027-01-02T11:00:00Z' }) } })
  expect(view.start).not.toHaveBeenCalled()
})
