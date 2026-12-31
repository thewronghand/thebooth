import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApi, type GpuFailure } from '@/lib/api'
import { engineWritesSettled, engineWriting } from '@/lib/engineWrites'
import { subscribeGpuFailures, type GpuFailureEvent } from '@/lib/gpuFailures'
import { endJobStreams, getJobStreamState, JOB_INTERRUPTED_MESSAGE, subscribeJobStream, watchStartedJobs } from '@/lib/jobStream'
import { FinishedJobs } from '@/features/songs/finishedJobs'
import { alignmentIssues, snapshot, songOf } from './fixtures'

class FakeEventSource {
  static CLOSED = 2
  static instances: FakeEventSource[] = []
  readyState = 1
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  listeners = new Map<string, (event: { data: string; lastEventId: string }) => void>()
  constructor(public url: string) { FakeEventSource.instances.push(this) }
  close() { this.readyState = FakeEventSource.CLOSED }
  addEventListener(name: string, callback: (event: { data: string; lastEventId: string }) => void) { this.listeners.set(name, callback) }
  emit(name: string, data: object, lastEventId: string) { this.listeners.get(name)?.({ data: JSON.stringify(data), lastEventId }) }
}

const detail: GpuFailure = { kind: 'gpu', cause: 'other', code: 719, name: 'GPU', memory_bytes: null, driver: null, restart: true }
let baseUrl = ''
let count = 0
const token = 'token'
let heard: GpuFailureEvent[]
let stops: (() => void)[]

beforeEach(() => {
  count += 1
  baseUrl = `http://127.0.0.1:${20000 + count}`
  heard = []
  stops = [subscribeGpuFailures((event) => { heard.push(event) })]
  FakeEventSource.instances = []
  vi.stubGlobal('EventSource', FakeEventSource)
})
afterEach(() => { for (const stop of stops) stop(); vi.unstubAllGlobals() })

function follow(jobId: string): FakeEventSource {
  stops.push(subscribeJobStream(baseUrl, token, jobId, () => {}))
  return FakeEventSource.instances.at(-1)!
}

describe('그래픽카드 오류 알리기', () => {
  it.each(['make', 'taste', 'export', 'recording'] as const)('%s 작업이 진행되다 실패하면 구독이 여럿이어도 한 번만 알린다', (kind) => {
    const id = `run-${kind}`
    const source = follow(id); follow(id)
    source.emit('status', snapshot({ id, kind, status: 'running' }), '1')
    source.emit('failed', snapshot({ id, kind, status: 'failed', detail }), '2')
    stops.push(subscribeJobStream(baseUrl, token, id, () => {}))
    expect(heard).toEqual([{ baseUrl, jobId: id, failure: detail }])
  })

  it('이미 끝나 있던 옛 작업과 정렬 실패는 알리지 않는다', () => {
    follow('old-job').emit('status', snapshot({ id: 'old-job', status: 'failed', detail }), '1')
    const source = follow('align-job')
    source.emit('status', snapshot({ id: 'align-job', status: 'running' }), '1')
    source.emit('failed', snapshot({ id: 'align-job', status: 'failed', detail: alignmentIssues() }), '2')
    expect(heard).toEqual([])
  })

  it('여기서 시작한 작업은 화면이 구독하지 않아도, 붙기 전에 이미 실패했어도 알린다', async () => {
    stops.push(watchStartedJobs())
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ job_id: 'quick' }))))
    await createApi({ baseUrl, token }).makeSong('song')
    const source = FakeEventSource.instances.at(-1)!
    expect(source.url).toContain('/jobs/quick/events')
    source.emit('status', snapshot({ id: 'quick', status: 'failed', detail }), '1')
    expect(heard.map(({ jobId }) => jobId)).toEqual(['quick'])
    expect(source.readyState).toBe(FakeEventSource.CLOSED)
    follow('quick').emit('status', snapshot({ id: 'quick', status: 'failed', detail }), '1')
    expect(heard).toHaveLength(1)
  })
})

describe('엔진이 바뀐 뒤의 작업', () => {
  it('진행 중이던 작업은 중단된 실패로 끝내고, 이미 끝난 실패의 문구는 바꾸지 않는다', () => {
    follow('mid').emit('status', snapshot({ id: 'mid', status: 'running' }), '1')
    const broken = follow('broken-text')
    broken.emit('status', snapshot({ id: 'broken-text', status: 'running' }), '1')
    broken.emit('failed', snapshot({ id: 'broken-text', status: 'failed', error: '실패: 그래픽카드 오류로 처리하지 못했어요.', detail }), '2')
    endJobStreams(baseUrl, token)
    expect(getJobStreamState(baseUrl, token, 'mid').snapshot).toMatchObject({ status: 'failed', error: JOB_INTERRUPTED_MESSAGE })
    expect(getJobStreamState(baseUrl, token, 'broken-text').snapshot?.error).toBe('실패: 그래픽카드 오류로 처리하지 못했어요.')
    const opened = FakeEventSource.instances.length
    follow('late')
    expect(FakeEventSource.instances).toHaveLength(opened)
    expect(getJobStreamState(baseUrl, token, 'late').error).toBe(JOB_INTERRUPTED_MESSAGE)
  })

  it('새 엔진이 기억하지 못하는 실패 작업을 이어 주고, 새 엔진의 작업이 생기면 그것을 쓴다', () => {
    const jobs = new FinishedJobs()
    const old = {} as Parameters<FinishedJobs['remember']>[0]
    const next = {} as Parameters<FinishedJobs['remember']>[0]
    const last = snapshot({ id: 'lost', status: 'failed', detail })
    jobs.remember(old, last)
    expect(jobs.restore(old, songOf()).last_job).toBeNull()
    expect(jobs.restore(next, songOf()).last_job).toBe(last)
    const fresh = snapshot({ id: 'fresh', status: 'done' })
    expect(jobs.restore(next, songOf({ last_job: fresh })).last_job).toBe(fresh)
    expect(jobs.restore(next, songOf()).last_job).toBeNull()
  })
})

it('바꾸는 요청이 떠 있는 동안만 엔진을 붙잡고, 끝나면 기다리던 쪽을 깨운다', async () => {
  let answer: (response: Response) => void = () => {}
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { answer = resolve })))
  const api = createApi({ baseUrl, token })
  const read = api.getSong('song')
  expect(engineWriting()).toBe(false)
  answer(new Response('{}')); await read
  const write = api.updateSong('song', { title: '새 제목' })
  expect(engineWriting()).toBe(true)
  const settled = vi.fn()
  const waiting = engineWritesSettled().then(settled)
  await Promise.resolve()
  expect(settled).not.toHaveBeenCalled()
  answer(new Response('{}')); await write; await waiting
  expect(settled).toHaveBeenCalledOnce()
})
