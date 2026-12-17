import { beforeEach, expect, it, vi } from 'vitest'
import { RecordingDesk } from '@/features/practice/recording/recordingStore'
import type { JobApi } from '@/features/practice/recording/stopJob'

const api = { start: vi.fn(async () => 'one'), append: vi.fn(async () => {}), discard: vi.fn(async () => {}) }
let desk: RecordingDesk
const sound = () => ({ at: 0, pcm: new Int16Array(8192 * 3) })
const sing = (song = 'song') => desk.recorderFor(song, () => {}).add(sound(), 0, (from, until) => [{ from, until, position: 0, semitones: 0, vocals: false }])
beforeEach(() => { vi.clearAllMocks(); api.append.mockImplementation(async () => {}); desk = new RecordingDesk(api) })

it('부르는 동안과 끝낸 뒤 내보낼 때까지 저장하지 않은 녹음으로 본다', async () => {
  expect(desk.unsaved('song')).toBe(false)
  sing(); expect(desk.unsaved('song')).toBe(true); expect(desk.unsaved('other')).toBe(false)
  const heard = vi.fn(); desk.subscribe(heard)
  await desk.keep('song')
  expect(heard).toHaveBeenCalled(); expect(desk.keptFor('song')).toMatchObject({ id: 'one', exported: null }); expect(desk.unsaved('song')).toBe(true)
  desk.exportStarted('one'); desk.exportEnded('one', '/a.mp3'); expect(desk.unsaved('song')).toBe(false); expect(desk.keptFor('song')?.exported).toBe('/a.mp3')
})
it('버리면 임시 파일을 지우고, 다른 곡 것은 건드리지 않는다', async () => {
  sing(); await desk.keep('song')
  desk.discard('other'); expect(api.discard).not.toHaveBeenCalled()
  desk.discard('song'); expect(desk.keptFor('song')).toBeNull(); await vi.waitFor(() => expect(api.discard).toHaveBeenCalledWith('one'))
})
it('새로 부르면 앞 녹음을 지운다', async () => {
  sing(); await desk.keep('song')
  sing(); expect(desk.keptFor('song')).toBeNull(); await vi.waitFor(() => expect(api.discard).toHaveBeenCalledWith('one'))
})
it('쓰지 못한 녹음은 남기지 않고 실패를 알린다', async () => {
  api.append.mockRejectedValue(new Error('공간 부족'))
  sing()
  await expect(desk.keep('song')).rejects.toThrow('공간 부족')
  expect(desk.keptFor('song')).toBeNull(); await vi.waitFor(() => expect(api.discard).toHaveBeenCalledWith('one'))
})
it('버린 뒤 화면이 내려가도 다시 남기지 않는다', async () => {
  sing(); desk.discard('song'); await desk.keep('song')
  expect(desk.keptFor('song')).toBeNull()
})
it('앞부분을 쓴 뒤 실패하면 쓴 데까지 남긴다', async () => {
  let turn = 0
  api.append.mockImplementation(async () => { turn += 1; if (turn === 2) throw new Error('공간 부족') })
  for (let index = 0; index < 12; index += 1) sing()
  await desk.keep('song')
  expect(desk.keptFor('song')).toMatchObject({ id: 'one', cut: true, takes: { length: 6 } }); expect(api.discard).not.toHaveBeenCalled()
})
it('다시 내보내는 동안에는 저장하지 않은 녹음으로 보고, 실패해도 앞서 내보낸 파일은 남는다', async () => {
  sing(); await desk.keep('song')
  desk.exportStarted('one'); desk.exportEnded('one', '/a.mp3'); expect(desk.anyUnsaved()).toBeNull()
  desk.exportStarted('one'); expect(desk.anyUnsaved()).toBe('song')
  desk.exportEnded('one', null); expect(desk.anyUnsaved()).toBeNull(); expect(desk.keptFor('song')?.exported).toBe('/a.mp3')
})
it('버리면 시작을 기다리던 작업까지 취소하고, 작업이 멈춘 뒤에 파일을 지운다', async () => {
  sing(); await desk.keep('song')
  let status = 'running', requested = false
  const jobs = {
    getJob: vi.fn(async () => ({ status, cancel_requested: requested })),
    cancelJob: vi.fn(async () => { requested = true; return { ok: true } })
  }
  let accept!: (job: { job_id: string }) => void
  const started = desk.startJob('one', jobs as unknown as JobApi, () => new Promise((resolve) => { accept = resolve }))
  desk.discard('song'); await Promise.resolve(); expect(jobs.cancelJob).not.toHaveBeenCalled()
  accept({ job_id: 'job' }); expect(await started).toBe('job')
  await vi.waitFor(() => expect(jobs.cancelJob).toHaveBeenCalledWith('job'))
  await vi.waitFor(() => expect(jobs.getJob.mock.calls.length).toBeGreaterThan(2))
  expect(api.discard).not.toHaveBeenCalled(); expect(jobs.cancelJob).toHaveBeenCalledOnce()
  status = 'cancelled'
  await vi.waitFor(() => expect(api.discard).toHaveBeenCalledWith('one'))
})
it('끝난 작업은 취소하지 않고, 처리 엔진이 없으면 기다리지 않고 지운다', async () => {
  const jobs = { getJob: vi.fn(async () => ({ status: 'done' })), cancelJob: vi.fn() }
  sing(); await desk.keep('song'); await desk.startJob('one', jobs as unknown as JobApi, async () => ({ job_id: 'job' }))
  desk.discard('song'); await vi.waitFor(() => expect(api.discard).toHaveBeenCalledOnce()); expect(jobs.cancelJob).not.toHaveBeenCalled()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  jobs.getJob.mockRejectedValue(new Error('연결 끊김'))
  sing(); await desk.keep('song'); await desk.startJob('one', jobs as unknown as JobApi, async () => ({ job_id: 'job' }))
  desk.discard('song'); await vi.waitFor(() => expect(api.discard).toHaveBeenCalledTimes(2)); warn.mockRestore()
})
