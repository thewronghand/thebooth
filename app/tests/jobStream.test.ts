import { afterEach, describe, expect, it, vi } from 'vitest'
import { getJobStreamState, restartJobStream, subscribeJobStream } from '@/lib/jobStream'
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
  it('내보내기 작업에서 나갔다 돌아오면 현재 스냅샷으로 다시 연결한다', () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const first = subscribeJobStream(base, token, job, () => {})
    const source = FakeEventSource.instances[0]
    source.onopen?.()
    source.emit('status', snapshot({ kind: 'export', status: 'running', stage: 'export', progress: 0.25 }), '1')
    expect(getJobStreamState(base, token, job).snapshot?.progress).toBe(0.25)
    first()
    const second = subscribeJobStream(base, token, job, () => {})
    const restored = FakeEventSource.instances[1]
    restored.onopen?.()
    restored.emit('status', snapshot({ kind: 'export', status: 'running', stage: 'export', progress: 0.75 }), '3')
    expect(getJobStreamState(base, token, job).snapshot?.progress).toBe(0.75)
    second()
  })

  it('맛보기(taste) 작업 이벤트도 진행 상황으로 읽는다', () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const unsubscribe = subscribeJobStream(base, token, job, () => {})
    const source = FakeEventSource.instances[0]
    source.onopen?.()
    source.emit('status', snapshot({ kind: 'taste', status: 'running', stage: 'separate', progress: 0.3 }), '1')
    const state = getJobStreamState(base, token, job)
    expect(state.error).toBeNull()
    expect(state.snapshot?.kind).toBe('taste')
    unsubscribe()
  })
  it('prepare 작업에 만들기가 이어 붙으면 같은 연결에서 종류가 바뀐다', () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const unsubscribe = subscribeJobStream(base, token, job, () => {})
    const source = FakeEventSource.instances[0]
    source.onopen?.()
    source.emit('status', snapshot({ kind: 'prepare', status: 'running', stage: 'separate', progress: 0.3 }), '1')
    expect(getJobStreamState(base, token, job)).toMatchObject({ error: null, snapshot: { kind: 'prepare' } })
    source.emit('status', snapshot({ kind: 'make', status: 'running', stage: 'separate', progress: 0.3 }), '2')
    expect(getJobStreamState(base, token, job)).toMatchObject({ error: null, snapshot: { kind: 'make', progress: 0.3 } })
    expect(source.close).not.toHaveBeenCalled()
    unsubscribe()
  })
  it('미리보기 영상 사본(proxy) 작업 이벤트도 진행 상황으로 읽는다', () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    const unsubscribe = subscribeJobStream(base, token, job, () => {})
    const source = FakeEventSource.instances[0]
    source.onopen?.()
    source.emit('status', snapshot({ kind: 'proxy', status: 'running', stage: 'proxy', progress: 0.4 }), '1')
    const state = getJobStreamState(base, token, job)
    expect(state.error).toBeNull()
    expect(state.snapshot?.progress).toBe(0.4)
    expect(source.close).not.toHaveBeenCalled()
    unsubscribe()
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
  it('오류로 끝난 연결은 다시 열고(상태를 비우고 구독자에게 알림), 정상 연결은 다시 열지 않는다', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')))
    const listener = vi.fn()
    const unsubscribe = subscribeJobStream(base, token, job, listener)
    const first = FakeEventSource.instances[0]
    first.onopen?.()
    first.emit('status', snapshot({ kind: 'pull', status: 'running', progress: 0.2 }), '1')
    restartJobStream(base, token, job)
    expect(FakeEventSource.instances).toHaveLength(1)
    first.readyState = FakeEventSource.CLOSED
    first.onerror?.()
    await vi.waitFor(() => expect(getJobStreamState(base, token, job).error).toBe('작업 상태를 확인할 수 없습니다.'))
    listener.mockClear()
    restartJobStream(base, token, job)
    expect(listener).toHaveBeenCalled()
    expect(getJobStreamState(base, token, job)).toEqual({ snapshot: null, lastSequence: 0, error: null })
    expect(FakeEventSource.instances).toHaveLength(2)
    const second = FakeEventSource.instances[1]
    second.onopen?.()
    second.emit('status', snapshot({ kind: 'pull', status: 'running', progress: 0.6 }), '5')
    expect(getJobStreamState(base, token, job).snapshot?.progress).toBe(0.6)
    unsubscribe()
    restartJobStream(base, token, job)
    expect(FakeEventSource.instances).toHaveLength(2)
  })
})
