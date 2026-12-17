import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { initialJobEventsState, type JobEventsState } from '@/lib/jobEvents'
import type { Api, JobSnapshot, Song } from '@/lib/api'
import type { WriteHelp } from '@/lib/folderCheck'
import { HookHarness } from './hookHarness'

const job = vi.hoisted(() => ({ state: null as unknown }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/hooks/useJob', () => ({ useJob: (id: string | null, onUpdate: (state: JobEventsState) => void) => { const state = (id ? job.state : initialJobEventsState) as JobEventsState; onUpdate(state); return state } }))
vi.mock('@/lib/folderCheck', async (original) => ({ ...await original<typeof import('@/lib/folderCheck')>(), checkFolder: () => folder }))
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import { useRecordingExport } from '@/features/practice/recording/useRecordingExport'

let folder: Promise<WriteHelp | null>
let harness: HookHarness | undefined
let exporting: ReturnType<typeof useRecordingExport>
const bridge = { startRecording: async () => 'one', appendRecording: async () => {}, discardRecording: vi.fn(async () => {}) }
const song = { id: 'song', export_defaults: { output_dir: '/out', output_dir_picked: true } } as unknown as Song
const api = {
  exportRecording: vi.fn(async () => ({ job_id: 'job' })),
  getJob: vi.fn(async (): Promise<Partial<JobSnapshot>> => ({ status: 'cancelled' })),
  cancelJob: vi.fn()
}
const update = (snapshot: Partial<JobSnapshot>) => { job.state = { ...initialJobEventsState, snapshot } }

beforeEach(async () => {
  vi.clearAllMocks(); vi.stubGlobal('window', { thebooth: bridge }); folder = Promise.resolve(null); update({ status: 'running' })
  recordingDesk.recorderFor('song', () => {}).add({ at: 0, pcm: new Int16Array(8192 * 3) }, 0, (from, until) => [{ from, until, position: 0, semitones: 0, vocals: false }])
  await recordingDesk.keep('song')
  const kept = recordingDesk.keptFor('song')!
  harness = new HookHarness(() => { exporting = useRecordingExport(api as unknown as Api, song, recordingDesk.keptFor('song') ?? kept); return null })
  await harness.flush()
})
afterEach(() => { harness?.unmount(); recordingDesk.discard('song'); vi.unstubAllGlobals() })

it('내보내면 파일 경로를 남기고, 다시 내보내다 실패해도 앞서 만든 파일을 잊지 않는다', async () => {
  await exporting.start(0); expect(recordingDesk.anyUnsaved()).toBe('song')
  harness!.rerender(); await harness!.flush(); expect(exporting.busy).toBe(true)
  update({ status: 'done', result: { path: '/out/a.mp3' } }); harness!.rerender(); await harness!.flush()
  expect(recordingDesk.keptFor('song')).toMatchObject({ exported: '/out/a.mp3', exporting: false })
  api.exportRecording.mockRejectedValueOnce(new Error('끊김'))
  await exporting.start(0); harness!.rerender(); await harness!.flush()
  expect(exporting.busy).toBe(false); expect(exporting.error).toBe('녹음을 내보내지 못했습니다.'); expect(recordingDesk.anyUnsaved()).toBeNull()
})

it('폴더를 쓸 수 없으면 이유를 보이고 내보내지 않는다', async () => {
  folder = Promise.resolve({ message: '내보내기 폴더를 찾을 수 없습니다.', executables: [] })
  await exporting.start(0); harness!.rerender(); await harness!.flush()
  expect(exporting.error).toBe('내보내기 폴더를 찾을 수 없습니다.'); expect(exporting.busy).toBe(false); expect(api.exportRecording).not.toHaveBeenCalled()
})

it('진행 연결이 끊기면 작업이 끝날 때까지 상태를 물어 만들어진 파일을 남긴다', async () => {
  job.state = { ...initialJobEventsState, error: '연결 끊김' }
  api.getJob.mockResolvedValueOnce({ status: 'running' }).mockResolvedValueOnce({ status: 'done', result: { path: '/out/a.mp3' } })
  await exporting.start(0); harness!.rerender(); await harness!.flush()
  expect(exporting.busy).toBe(true); expect(exporting.error).toBeNull()
  await vi.waitFor(() => expect(recordingDesk.keptFor('song')).toMatchObject({ exported: '/out/a.mp3', exporting: false }))
  harness!.rerender(); await harness!.flush(); expect(exporting.error).toBeNull(); expect(api.getJob).toHaveBeenCalledWith('job')
})

it('진행 연결이 끊기고 상태도 물을 수 없거나 작업이 실패했으면 이유를 보인다', async () => {
  job.state = { ...initialJobEventsState, error: '연결 끊김' }
  for (const [answer, reason] of [[() => Promise.reject(new Error('끊김')), '연결 끊김'], [async () => ({ status: 'failed', error: '공간 부족' }), '공간 부족']] as const) {
    api.getJob.mockImplementationOnce(answer as () => Promise<Partial<JobSnapshot>>)
    api.exportRecording.mockResolvedValueOnce({ job_id: reason })
    await exporting.start(0); harness!.rerender(); await harness!.flush(); await harness!.flush()
    expect(exporting.error).toBe(reason); expect(exporting.busy).toBe(false)
  }
})

it('폴더를 확인하는 사이 버리면 내보내기를 시작하지 않는다', async () => {
  let checked!: () => void
  folder = new Promise((resolve) => { checked = () => resolve(null) })
  const started = exporting.start(0)
  recordingDesk.discard('song'); checked(); await started
  expect(api.exportRecording).not.toHaveBeenCalled()
})

it('내보내는 중에 버리면 작업을 취소한 뒤 녹음을 지운다', async () => {
  let running = true
  api.getJob.mockImplementation(async () => ({ status: running ? 'running' : 'cancelled' }))
  api.cancelJob.mockImplementation(async () => { running = false })
  await exporting.start(0); recordingDesk.discard('song')
  await vi.waitFor(() => expect(bridge.discardRecording).toHaveBeenCalledWith('one'))
  expect(api.cancelJob).toHaveBeenCalledWith('job')
})
