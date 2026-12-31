import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { initialJobEventsState, type JobEventsState } from '@/lib/jobEvents'
import type { Api, JobSnapshot, Song } from '@/lib/api'
import { HookHarness } from './hookHarness'

const job = vi.hoisted(() => ({ state: null as unknown }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/hooks/useJob', () => ({ useJob: (id: string | null) => (id ? job.state : initialJobEventsState) as JobEventsState }))
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import { useResult, type Scoring } from '@/features/practice/recording/useResult'

const song = { id: 'song' } as unknown as Song
const GPU = '실패: 그래픽카드 오류로 처리하지 못했어요.'
let harness: HookHarness | undefined
let scoring: Scoring
const engine = () => ({ analyzeRecording: vi.fn(async () => ({ job_id: 'job' })), getJob: vi.fn(async () => ({ status: 'failed' })), cancelJob: vi.fn(async () => {}) })
const fail = (snapshot: Partial<JobSnapshot>) => { job.state = { ...initialJobEventsState, snapshot: { status: 'failed', ...snapshot } } }
async function settle(): Promise<void> { for (let turn = 0; turn < 3; turn += 1) { harness!.rerender(); await harness!.flush() } }
async function open(api: ReturnType<typeof engine>): Promise<void> {
  harness?.unmount()
  harness = new HookHarness(() => { scoring = useResult(api as unknown as Api, song, recordingDesk.keptFor('song')!, []); return null })
  await harness.flush(); await settle()
}

beforeEach(async () => {
  vi.stubGlobal('window', { thebooth: { startRecording: async () => 'one', appendRecording: async () => {}, discardRecording: async () => {} } })
  recordingDesk.recorderFor('song', () => {}).add({ at: 0, pcm: new Int16Array(8192 * 3) }, 0, (from, until) => [{ from, until, position: 0, semitones: 0, vocals: false }])
  await recordingDesk.keep('song')
})
afterEach(() => { harness?.unmount(); harness = undefined; recordingDesk.discard('song'); vi.unstubAllGlobals() })

it('그래픽카드 오류로 점수를 못 내면 엔진이 다시 켜져도 녹음을 두고 기다렸다가, 누르면 새 엔진에서 계산한다', async () => {
  fail({ error: GPU, detail: { kind: 'gpu', cause: 'other', code: 719, name: null, memory_bytes: null, driver: null, restart: true } })
  const old = engine()
  await open(old)
  expect(old.analyzeRecording).toHaveBeenCalledOnce(); expect(scoring).toMatchObject({ state: 'stopped', message: GPU })
  const restarted = engine()
  await open(restarted)
  expect(recordingDesk.unsaved('song')).toBe(true)
  expect(scoring).toMatchObject({ state: 'stopped', message: GPU }); expect(restarted.analyzeRecording).not.toHaveBeenCalled()
  job.state = { ...initialJobEventsState, snapshot: { status: 'running' } }
  if (scoring.state === 'stopped') scoring.retry()
  await settle()
  expect(restarted.analyzeRecording).toHaveBeenCalledOnce(); expect(scoring.state).toBe('working')
  expect(recordingDesk.keptFor('song')?.scoreError).toBeNull()
})

it('다른 오류로 멈춘 점수는 화면을 다시 열면 바로 다시 계산한다', async () => {
  fail({ error: '실패', detail: null })
  await open(engine())
  const next = engine()
  await open(next)
  expect(next.analyzeRecording).toHaveBeenCalledOnce()
})
