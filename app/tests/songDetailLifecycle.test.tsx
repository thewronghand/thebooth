import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ApiError, type Api, type Song } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'
import { HookHarness } from './hookHarness'
import { snapshot, songOf, songSource } from './fixtures'

const shared = vi.hoisted(() => ({ job: { snapshot: null, error: null, lastSequence: 0 } as JobEventsState }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/hooks/useJob', async () => {
  const { useEffect } = await import('./hookHarness')
  return { useJob: (_id: string | null, onUpdate?: (state: JobEventsState) => void) => { const state = shared.job; useEffect(() => { onUpdate?.(state) }, [onUpdate, state]); return state } }
})
import { useSongController } from '@/features/songs/useSongController'
import { exportRequest, initialExport } from '@/features/songs/songLogic'

const song: Song = songOf({ id: 'song', title: '곡', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'stale' }, has_lyrics: true, job: null, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null })
const running: Song = { ...song, job: { job_id: 'job-1', kind: 'make', status: 'running' } }
const done = snapshot({ id: 'job-1', status: 'done' })
const ready: Song = { ...song, status: { ...song.status, alignment: 'ready' }, last_job: done }
let harness: HookHarness | undefined
let state: ReturnType<typeof useSongController>
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('window', { setTimeout, clearTimeout }); shared.job = { snapshot: null, error: null, lastSequence: 0 } })
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done }); return { promise, resolve } }
async function mount(api: Api) { harness = new HookHarness(() => { state = useSongController(api, song.id); return null }); await harness.flush() }

it('곡 상세를 바꾸는 그 자리(불러오기·setSong·404)에서 onSong으로 알리고 다시 그리기 전에도 current로 읽히며, 언마운트 뒤 늦게 온 응답·setSong은 알리지 않는다', async () => {
  const late = deferred<Song>()
  const getSong = vi.fn().mockResolvedValueOnce(song).mockRejectedValueOnce(new ApiError(404, '없음', [], null)).mockImplementationOnce(() => late.promise)
  const onSong = vi.fn()
  const api = { getSong } as unknown as Api
  harness = new HookHarness(() => { state = useSongController(api, song.id, onSong); return null }); await harness.flush()
  expect(onSong.mock.calls).toEqual([[song]])
  state.setSong(ready)
  expect(onSong).toHaveBeenLastCalledWith(ready)
  expect(state.current()).toBe(ready)
  expect(state.song).toBe(song)
  await state.refresh(); await harness.flush()
  expect(onSong).toHaveBeenLastCalledWith(null)
  const pending = state.refresh()
  harness.unmount(); harness = undefined
  late.resolve(running); await pending
  state.setSong(song)
  expect(onSong).toHaveBeenCalledTimes(3)
})
it('끝난 작업 이벤트를 받으면 곡을 다시 조회한다', async () => {
  const getSong = vi.fn().mockResolvedValueOnce(running).mockResolvedValue(ready)
  await mount({ getSong } as unknown as Api)
  shared.job = { snapshot: done, error: null, lastSequence: 1 }; harness!.rerender(); await harness!.flush()
  expect(getSong).toHaveBeenCalledTimes(2); expect(state.song?.status.alignment).toBe('ready')
})
it('처리만 시작하면 prepare를 부르고 곡을 다시 읽으며, 거절되면 오류를 남긴다', async () => {
  const processing: Song = { ...song, job: { job_id: 'sound', kind: 'prepare', status: 'running' } }
  const prepareSong = vi.fn().mockResolvedValueOnce({ job_id: 'sound' }).mockRejectedValueOnce(new ApiError(409, '만드는 중이에요.'))
  await mount({ getSong: vi.fn().mockResolvedValueOnce(song).mockResolvedValue(processing), prepareSong } as unknown as Api)
  await expect(state.start('prepare')).resolves.toBe(true); await harness!.flush()
  expect(prepareSong).toHaveBeenCalledWith(song.id); expect(state.song?.job?.kind).toBe('prepare'); expect(state.jobId).toBe('sound')
  await expect(state.start('prepare')).resolves.toBe(false); await harness!.flush()
  expect(state.error).toBe('만드는 중이에요.')
})
it('이미 끝난 작업은 진행 연결이 끊겨도 그 작업의 결과를 보인다', async () => {
  shared.job = { snapshot: null, error: '처리 엔진이 멈춰 작업이 중단되었습니다.', lastSequence: 0 }
  await mount({ getSong: async () => ready } as unknown as Api)
  expect(state.job).toMatchObject({ snapshot: done, error: null })
  state.setSong(running); await harness!.flush()
  expect(state.job.error).toBe('처리 엔진이 멈춰 작업이 중단되었습니다.')
})
it.each([
  ['엔진이 바뀌기 전에 실패한 작업', { last_job: snapshot({ id: 'job-1', status: 'failed', error: '그래픽카드 오류' }), job: null }, null],
  ['엔진이 멈춰 중단된 작업', running, snapshot({ id: 'job-1', status: 'failed', error: '그래픽카드 오류' })]
] as const)('%s은 새 엔진이 기억하지 못해도 작업 줄에 남는다', async (_name, before, interrupted) => {
  let api = { getSong: async () => ({ ...song, ...before }) } as unknown as Api
  harness = new HookHarness(() => { state = useSongController(api, song.id); return null }); await harness.flush()
  if (interrupted) shared.job = { snapshot: interrupted, error: null, lastSequence: 1 }
  harness.rerender(); await harness.flush()
  api = { getSong: async () => song } as unknown as Api
  shared.job = { snapshot: null, error: null, lastSequence: 0 }
  harness.rerender(); await harness.flush()
  expect(state.song?.last_job).toMatchObject({ id: 'job-1', status: 'failed' })
  expect(state.snapshot?.error).toBe('그래픽카드 오류')
})
it('더 먼저 시작한 응답은 최신 곡을 덮어쓰지 않는다', async () => {
  const first = deferred<Song>(); const second = deferred<Song>()
  const getSong = vi.fn().mockResolvedValue(ready).mockResolvedValueOnce(song).mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise)
  await mount({ getSong } as unknown as Api)
  const a = state.refresh(); const b = state.refresh(); second.resolve(ready); await b; await harness!.flush()
  first.resolve(running); await a; await harness!.flush()
  expect(state.song).toEqual(ready)
})
it('작업이 진행되면 5초마다 조회하고 화면이 사라지면 중단한다', async () => {
  const getSong = vi.fn().mockResolvedValue(running)
  await mount({ getSong } as unknown as Api)
  await vi.advanceTimersByTimeAsync(5000); await harness!.flush()
  expect(getSong).toHaveBeenCalledTimes(2)
  harness!.unmount(); await vi.advanceTimersByTimeAsync(10000)
  expect(getSong).toHaveBeenCalledTimes(2)
})
it('proxy 결과가 아닌 내보내기 결과를 각각 구분한다', async () => {
  const last = snapshot({ id: 'export-1', kind: 'export', status: 'done' })
  const proxy = snapshot({ id: 'proxy-1', kind: 'proxy', status: 'running' })
  const current: Song = { ...song, last_job: last, last_proxy_job: proxy, job: { job_id: proxy.id, kind: 'proxy', status: 'running' } }
  shared.job = { snapshot: proxy, error: null, lastSequence: 1 }
  await mount({ getSong: async () => current } as unknown as Api)
  expect(state.snapshot?.id).toBe('proxy-1'); expect(state.song?.last_job?.id).toBe('export-1')
})
it('만들기와 내보내기 호출에서 각각 해당 API와 설정을 전달한다', async () => {
  const makeSong = vi.fn().mockResolvedValue({ job_id: 'make' })
  const exportSong = vi.fn().mockResolvedValue({ job_id: 'export' })
  await mount({ getSong: async () => song, makeSong, exportSong } as unknown as Api)
  expect(await state.start('make')).toBe(true); await harness!.flush()
  const form = exportRequest({ ...initialExport(null), output_dir: '/tmp' }, 'smooth', 'landscape')
  expect(await state.start('export', form)).toBe(true); await harness!.flush()
  expect(makeSong).toHaveBeenCalledWith(song.id)
  expect(exportSong).toHaveBeenCalledWith(song.id, form)
  expect(state.variants).toEqual(form.variants)
})
