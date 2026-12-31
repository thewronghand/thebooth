import { ApiError, createApi, type Api, type JobSnapshot } from './api'
import { announceGpuFailure } from './gpuFailures'
import { initialJobEventsState, isTerminal, jobEventsReducer, type JobEventAction, type JobEventsState } from './jobEvents'
import { timeout } from './scheduler'
import { noteSeenJob, subscribeStartedJobs, wasStartedHere } from './startedJobs'

const eventNames = ['status', 'progress', 'message', 'done', 'failed', 'cancelled'] as const
type JobEventName = typeof eventNames[number]
const terminalEvents = new Set<string>(['done', 'failed', 'cancelled'])
const streams = new Map<string, JobStream>()
const endedConnections = new Set<string>()
const RECONNECT_DELAY_MS = 1_000
const MAX_RECONNECT_ATTEMPTS = 3
export const JOB_NOT_FOUND_MESSAGE = '작업 기록을 찾을 수 없습니다.'
export const JOB_INTERRUPTED_MESSAGE = '처리 엔진이 멈춰 작업이 중단되었습니다.'

function streamKey(baseUrl: string, token: string, jobId: string): string {
  return JSON.stringify([baseUrl, token, jobId])
}

function connectionKey(baseUrl: string, token: string): string {
  return JSON.stringify([baseUrl, token])
}

function parseSnapshot(data: string, jobId: string): JobSnapshot {
  const value: unknown = JSON.parse(data)
  if (typeof value !== 'object' || value === null ||
    !('id' in value) || value.id !== jobId ||
    !('kind' in value) || !['make', 'export', 'pull', 'proxy', 'taste', 'recording', 'recording_export'].includes(String(value.kind)) ||
    !('status' in value) || typeof value.status !== 'string' ||
    !['queued', 'running', 'done', 'failed', 'cancelled'].includes(value.status)) {
    throw new Error('작업 이벤트 형식이 올바르지 않습니다.')
  }
  return value as JobSnapshot
}

class JobStream {
  private state: JobEventsState = initialJobEventsState
  private listeners = new Set<() => void>()
  private source?: EventSource
  private expectingSnapshot = true
  private recovering = false
  private reconnectAttempts = 0
  private stopReconnect?: () => void
  private disposed = false

  constructor(private readonly api: Api, private readonly baseUrl: string, private readonly token: string, private readonly jobId: string) {}

  getState(): JobEventsState {
    return this.state
  }

  get listenerCount(): number {
    return this.listeners.size
  }

  subscribe(listener: () => void): () => void {
    const callback = () => listener()
    this.listeners.add(callback)
    return () => { this.listeners.delete(callback) }
  }

  belongsTo(baseUrl: string, token: string): boolean {
    return this.baseUrl === baseUrl && this.token === token
  }

  end(): void {
    this.stopReconnect?.()
    this.source?.close()
    this.recovering = true
    const { snapshot } = this.state
    if (snapshot && isTerminal(snapshot.status)) return
    this.dispatch(snapshot
      ? { type: 'snapshot', snapshot: { ...snapshot, status: 'failed', error: JOB_INTERRUPTED_MESSAGE, detail: null } }
      : { type: 'error', message: JOB_INTERRUPTED_MESSAGE })
  }

  start(): void {
    if (this.disposed) return
    if (this.ended()) { this.end(); return }
    try {
      const source = new EventSource(this.api.eventsUrl(this.jobId))
      this.source = source
      source.onopen = () => { this.expectingSnapshot = true; this.reconnectAttempts = 0 }
      for (const name of eventNames) {
        source.addEventListener(name, (event) => this.receive(name, event as MessageEvent<string>))
      }
      source.onerror = () => {
        // 외부 제약: EventSource는 네트워크 단절이면 스스로 다시 연결하고, HTTP 오류면 CLOSED로 멈춘다.
        if (this.source === source && source.readyState === EventSource.CLOSED && !this.recovering) {
          this.recovering = true
          source.close()
          void this.recoverSnapshot()
        }
      }
    } catch {
      this.dispatch({ type: 'error', message: '작업 진행 상황에 연결할 수 없습니다.' })
    }
  }

  restart(): void {
    if (this.disposed || !this.state.error) return
    this.stopReconnect?.()
    this.source?.close()
    this.source = undefined
    this.expectingSnapshot = true
    this.recovering = false
    this.reconnectAttempts = 0
    this.state = initialJobEventsState
    for (const listener of this.listeners) listener()
    this.start()
  }

  dispose(): void {
    this.disposed = true
    this.stopReconnect?.()
    this.source?.close()
  }

  private dispatch(action: JobEventAction): void {
    if (this.disposed) return
    const next = jobEventsReducer(this.state, action)
    if (next === this.state) return
    const before = this.state.snapshot
    this.state = next
    const { snapshot } = next
    if (snapshot?.status === 'failed' && snapshot.detail?.kind === 'gpu' && (before ? !isTerminal(before.status) : wasStartedHere(this.jobId))) {
      announceGpuFailure({ baseUrl: this.baseUrl, jobId: this.jobId, failure: snapshot.detail })
    }
    for (const listener of this.listeners) listener()
  }

  private receive(name: JobEventName, event: MessageEvent<string>): void {
    try {
      const snapshot = parseSnapshot(event.data, this.jobId)
      if (!/^(0|[1-9]\d*)$/.test(event.lastEventId)) throw new Error('invalid event id')
      const sequence = Number(event.lastEventId)
      if (!Number.isSafeInteger(sequence)) throw new Error('invalid event id')
      this.reconnectAttempts = 0
      if (name === 'status' && this.expectingSnapshot) {
        this.expectingSnapshot = false
        this.dispatch({ type: 'snapshot', sequence, snapshot })
      } else {
        this.dispatch({ type: 'event', sequence, snapshot })
      }
      if (terminalEvents.has(name) || isTerminal(snapshot.status)) this.source?.close()
    } catch {
      this.source?.close()
      this.dispatch({ type: 'error', message: '작업 진행 상황을 읽을 수 없습니다.' })
    }
  }

  private ended(): boolean {
    return endedConnections.has(connectionKey(this.baseUrl, this.token))
  }

  private async recoverSnapshot(): Promise<void> {
    try {
      const snapshot = await this.api.getJob(this.jobId)
      if (this.disposed || this.ended()) return
      this.dispatch({ type: 'snapshot', snapshot })
      if (isTerminal(snapshot.status) || (this.state.snapshot && isTerminal(this.state.snapshot.status))) return
      if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
        this.dispatch({ type: 'error', message: '작업 진행 상황에 다시 연결할 수 없습니다.' })
        return
      }
      this.reconnectAttempts += 1
      this.stopReconnect = timeout(() => {
        this.recovering = false
        this.start()
      }, RECONNECT_DELAY_MS)
    } catch (error) {
      if (this.ended()) return
      const message = error instanceof ApiError
        ? error.status === 404 ? JOB_NOT_FOUND_MESSAGE : error.message
        : '작업 상태를 확인할 수 없습니다.'
      this.dispatch({ type: 'error', message })
    }
  }
}

export function getJobStreamState(baseUrl: string, token: string, jobId: string): JobEventsState {
  return streams.get(streamKey(baseUrl, token, jobId))?.getState() ?? initialJobEventsState
}

export function restartJobStream(baseUrl: string, token: string, jobId: string): void {
  streams.get(streamKey(baseUrl, token, jobId))?.restart()
}

export function subscribeJobStream(baseUrl: string, token: string, jobId: string, listener: () => void): () => void {
  noteSeenJob({ baseUrl, token }, jobId)
  const key = streamKey(baseUrl, token, jobId)
  let stream = streams.get(key)
  const isNew = !stream
  if (!stream) {
    stream = new JobStream(createApi({ baseUrl, token }), baseUrl, token, jobId)
    streams.set(key, stream)
  }
  const current = stream
  const unsubscribe = current.subscribe(listener)
  if (isNew) current.start()
  let subscribed = true
  return () => {
    if (!subscribed) return
    subscribed = false
    unsubscribe()
    if (current.listenerCount === 0 && streams.get(key) === current) {
      streams.delete(key)
      current.dispose()
    }
  }
}

export function endJobStreams(baseUrl: string, token: string): void {
  endedConnections.add(connectionKey(baseUrl, token))
  for (const stream of [...streams.values()]) if (stream.belongsTo(baseUrl, token)) stream.end()
}

export function watchStartedJobs(): () => void {
  const watches = new Set<() => void>()
  const stopListening = subscribeStartedJobs(({ baseUrl, token }, jobId) => {
    let stop = () => {}
    const check = () => {
      const { snapshot, error } = getJobStreamState(baseUrl, token, jobId)
      if (error || (snapshot && isTerminal(snapshot.status))) { watches.delete(stop); stop() }
    }
    stop = subscribeJobStream(baseUrl, token, jobId, check)
    watches.add(stop)
    check()
  })
  return () => {
    stopListening()
    for (const stop of watches) stop()
  }
}
