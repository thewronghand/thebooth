import { afterEach, describe, expect, it, vi } from 'vitest'
import { getJobStreamState, subscribeJobStream } from '@/lib/jobStream'
import { initialStageHistory, makeStages, recordMakeSnapshot, stageDisplay, type MakeSessionState } from '@/features/make/makeLogic'
import { snapshot } from './fixtures'

class FakeEventSource {
  static CLOSED = 2
  static instances: FakeEventSource[] = []
  readyState = 1
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  listeners = new Map<string, (event: { data: string; lastEventId: string }) => void>()
  close = vi.fn(() => { this.readyState = FakeEventSource.CLOSED })

  constructor(public url: string) { FakeEventSource.instances.push(this) }
  addEventListener(name: string, callback: (event: { data: string; lastEventId: string }) => void) {
    this.listeners.set(name, callback)
  }
  emit(name: string, data: object, lastEventId = '') {
    this.listeners.get(name)?.({ data: JSON.stringify(data), lastEventId })
  }
}

const base = 'http://127.0.0.1:12345'
const token = 'token'
const job = 'job-1'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  FakeEventSource.instances = []
})

describe('작업 이벤트 연결', () => {
  it('저장과 정렬 단계를 받아 두 번째 저장에서 정렬 완료를 유지한다', () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    let session: MakeSessionState = {
      engineKey: 'engine', job: { id: job, guide: false, video: true, startedAt: 0 },
      lastStatus: null, result: null, lost: false, history: initialStageHistory
    }
    const unsubscribe = subscribeJobStream(base, token, job, () => {
      const state = getJobStreamState(base, token, job)
      if (state.snapshot) session = recordMakeSnapshot(session, state.snapshot)
    })
    try {
      const source = FakeEventSource.instances[0]
      const stages = makeStages(false, true)
      const writing = snapshot({ status: 'running', stage: 'write' })
      source.onopen?.()
      source.emit('status', snapshot({ status: 'running', stage: 'load' }), '1')
      source.emit('progress', writing, '2')
      source.emit('message', writing, '3')
      source.onopen?.()
      source.emit('status', writing, '3')
      source.emit('progress', writing, '4')
      expect(stageDisplay('align', 'write', 'running', session.history, stages)).toBe('pending')
      source.emit('progress', writing, '5')
      expect(stageDisplay('align', 'write', 'running', session.history, stages)).toBe('pending')
      source.emit('progress', snapshot({ status: 'running', stage: 'align' }), '6')
      source.emit('progress', writing, '7')
      expect(stageDisplay('align', 'write', 'running', session.history, stages)).toBe('done')
    } finally {
      unsubscribe()
    }
  })

  it.each(['done', 'failed', 'cancelled'] as const)('첫 스냅샷이 %s이면 종료 이벤트를 기다리지 않고 연결을 닫는다', (status) => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const unsubscribe = subscribeJobStream(base, token, job, () => {})
    const source = FakeEventSource.instances[0]
    source.onopen?.()
    source.emit('status', snapshot({ status }), '4')
    expect(getJobStreamState(base, token, job).snapshot?.status).toBe(status)
    expect(source.close).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('같은 작업의 연결을 공유하고 재연결 스냅샷과 중복 종료 이벤트를 처리한다', () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const first = subscribeJobStream(base, token, job, () => {})
    const second = subscribeJobStream(base, token, job, () => {})
    expect(FakeEventSource.instances).toHaveLength(1)
    const source = FakeEventSource.instances[0]
    source.onopen?.()
    source.emit('status', snapshot({ status: 'running' }), '0')
    source.emit('progress', snapshot({ status: 'running', progress: 0.5 }), '5')
    source.onopen?.()
    source.emit('status', snapshot({ status: 'running', progress: 0.8 }), '8')
    expect(getJobStreamState(base, token, job).snapshot?.progress).toBe(0.8)
    source.emit('progress', snapshot({ status: 'running', progress: 0.4 }), '7')
    expect(getJobStreamState(base, token, job).snapshot?.progress).toBe(0.8)
    source.emit('done', snapshot({ status: 'done' }), '9')
    expect(source.close).toHaveBeenCalledTimes(1)
    expect(getJobStreamState(base, token, job).lastSequence).toBe(9)
    first()
    expect(source.close).toHaveBeenCalledTimes(1)
    second()
    expect(source.close).toHaveBeenCalledTimes(2)
  })

  it('연결이 닫히면 스냅샷을 한 번 조회한다', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(snapshot({ status: 'failed' }))))
    vi.stubGlobal('fetch', fetchMock)
    const unsubscribe = subscribeJobStream(base, token, job, () => {})
    const source = FakeEventSource.instances[0]
    source.readyState = FakeEventSource.CLOSED
    source.onerror?.()
    source.onerror?.()
    await vi.waitFor(() => expect(getJobStreamState(base, token, job).snapshot?.status).toBe('failed'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('스냅샷도 조회하지 못하면 오류 상태로 둔다', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')))
    const unsubscribe = subscribeJobStream(base, token, job, () => {})
    const source = FakeEventSource.instances[0]
    source.readyState = FakeEventSource.CLOSED
    source.onerror?.()
    await vi.waitFor(() => expect(getJobStreamState(base, token, job).error).toBe('작업 상태를 확인할 수 없습니다.'))
    unsubscribe()
  })

  it('진행 중 스냅샷을 복구하면 지연 후 다시 연결하고 반복 횟수를 제한한다', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(JSON.stringify(snapshot({ status: 'running' })))))
    const unsubscribe = subscribeJobStream(base, token, job, () => {})
    try {
      for (let index = 0; index < 4; index += 1) {
        const source = FakeEventSource.instances[index]
        source.readyState = FakeEventSource.CLOSED
        source.onerror?.()
        await vi.advanceTimersByTimeAsync(0)
        if (index < 3) {
          expect(FakeEventSource.instances).toHaveLength(index + 1)
          await vi.advanceTimersByTimeAsync(1_000)
          expect(FakeEventSource.instances).toHaveLength(index + 2)
        }
      }
      expect(getJobStreamState(base, token, job).error).toBe('작업 진행 상황에 다시 연결할 수 없습니다.')
      await vi.advanceTimersByTimeAsync(5_000)
      expect(FakeEventSource.instances).toHaveLength(4)
    } finally {
      unsubscribe()
    }
  })

  it('404 스냅샷은 작업 기록이 없다는 오류로 표시한다', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"error":"없음"}', { status: 404 })))
    const unsubscribe = subscribeJobStream(base, token, job, () => {})
    const source = FakeEventSource.instances[0]
    source.readyState = FakeEventSource.CLOSED
    source.onerror?.()
    await vi.waitFor(() => expect(getJobStreamState(base, token, job).error).toBe('작업 기록을 찾을 수 없습니다.'))
    unsubscribe()
  })

  it('다른 API 오류의 메시지는 그대로 표시한다', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"error":"서버 오류 원문"}', { status: 500 })))
    const unsubscribe = subscribeJobStream(base, token, job, () => {})
    const source = FakeEventSource.instances[0]
    source.readyState = FakeEventSource.CLOSED
    source.onerror?.()
    await vi.waitFor(() => expect(getJobStreamState(base, token, job).error).toBe('서버 오류 원문'))
    unsubscribe()
  })

  it('같은 함수를 두 번 구독해도 마지막 구독이 끝날 때 연결을 닫는다', () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const listener = () => {}
    const first = subscribeJobStream(base, token, job, listener)
    const second = subscribeJobStream(base, token, job, listener)
    const source = FakeEventSource.instances[0]
    first()
    expect(source.close).not.toHaveBeenCalled()
    second()
    expect(source.close).toHaveBeenCalledTimes(1)
  })

  it('재연결 대기 중 마지막 구독을 해제하면 연결하지 않는다', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(JSON.stringify(snapshot({ status: 'queued' })))))
    const unsubscribe = subscribeJobStream(base, token, job, () => {})
    const source = FakeEventSource.instances[0]
    source.readyState = FakeEventSource.CLOSED
    source.onerror?.()
    await vi.advanceTimersByTimeAsync(0)
    unsubscribe()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(FakeEventSource.instances).toHaveLength(1)
  })

  it('연결이 열린 뒤에는 연속 실패 횟수를 다시 센다', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(JSON.stringify(snapshot({ status: 'running' })))))
    const unsubscribe = subscribeJobStream(base, token, job, () => {})
    try {
      for (let index = 0; index < 5; index += 1) {
        const source = FakeEventSource.instances[index]
        if (index === 2) source.onopen?.()
        source.readyState = FakeEventSource.CLOSED
        source.onerror?.()
        await vi.advanceTimersByTimeAsync(1_000)
      }
      expect(FakeEventSource.instances).toHaveLength(6)
      expect(getJobStreamState(base, token, job).error).toBeNull()
    } finally {
      unsubscribe()
    }
  })

  it('정상 이벤트를 받은 뒤에도 연속 실패 횟수를 다시 센다', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(JSON.stringify(snapshot({ status: 'running' })))))
    const unsubscribe = subscribeJobStream(base, token, job, () => {})
    try {
      for (let index = 0; index < 5; index += 1) {
        const source = FakeEventSource.instances[index]
        if (index === 2) source.emit('status', snapshot({ status: 'running' }), '4')
        source.readyState = FakeEventSource.CLOSED
        source.onerror?.()
        await vi.advanceTimersByTimeAsync(1_000)
      }
      expect(FakeEventSource.instances).toHaveLength(6)
      expect(getJobStreamState(base, token, job).error).toBeNull()
    } finally {
      unsubscribe()
    }
  })

  it('id, 종류 또는 상태가 잘못된 이벤트는 연결 오류로 처리한다', () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const invalid = [
      { kind: 'make', status: 'running' },
      { id: job, kind: 'invalid', status: 'running' },
      { id: job, kind: 'make', status: 'invalid' }
    ]
    for (const [index, data] of invalid.entries()) {
      const unsubscribe = subscribeJobStream(base, token, job, () => {})
      const source = FakeEventSource.instances[index]
      source.onopen?.()
      source.emit('status', data, '0')
      expect(getJobStreamState(base, token, job).error).toBe('작업 진행 상황을 읽을 수 없습니다.')
      expect(source.close).toHaveBeenCalled()
      unsubscribe()
    }
  })
})
