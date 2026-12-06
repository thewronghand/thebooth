import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { initialJobEventsState, type JobEventsState } from '@/lib/jobEvents'
import { getJobStreamState, restartJobStream, subscribeJobStream } from '@/lib/jobStream'
import { useSidecar } from '@/lib/sidecarContext'

type JobStates = Readonly<Record<string, JobEventsState>>
type Held = { connection: string; stops: Map<string, () => void> }

const noop = () => {}

function release(held: Held | null): void {
  for (const stop of held?.stops.values() ?? []) stop()
}

/**
 * 여러 작업의 진행 상태를 한꺼번에 구독한다(useJob의 여러 개 판). 작업 id → 상태.
 * 같은 작업을 다른 화면이 구독해도 스트림은 하나다(jobStream이 공유).
 * id 목록이 바뀌면 더해진 작업만 구독하고 빠진 작업만 놓는다 — 그대로 남은 작업의 연결·상태는 유지된다.
 */
export function useJobs(jobIds: readonly string[], onUpdate?: (states: JobStates) => void): JobStates {
  const sidecar = useSidecar()
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const key = JSON.stringify([...new Set(jobIds)].sort())
  // 작업별 구독은 아래 효과가 id 차이만큼 걸고 놓는다. 외부 저장소 구독은 알림 함수 하나만 바꿔 끼운다.
  const notify = useRef<() => void>(noop)
  const held = useRef<Held | null>(null)
  const subscribe = useCallback((listener: () => void) => {
    notify.current = listener
    return () => { if (notify.current === listener) notify.current = noop }
  }, [])
  useEffect(() => {
    const connection = baseUrl && token ? JSON.stringify([baseUrl, token]) : null
    if (held.current && held.current.connection !== connection) { release(held.current); held.current = null }
    if (!baseUrl || !token || !connection) return
    const current = held.current ?? { connection, stops: new Map<string, () => void>() }
    held.current = current
    const ids = new Set(JSON.parse(key) as string[])
    for (const [id, stop] of current.stops) {
      if (!ids.has(id)) { stop(); current.stops.delete(id) }
    }
    for (const id of ids) {
      if (!current.stops.has(id)) current.stops.set(id, subscribeJobStream(baseUrl, token, id, () => notify.current()))
    }
    // 렌더와 구독 사이에 바뀐 상태를 놓치지 않게 한 번 확인시킨다.
    notify.current()
  }, [baseUrl, token, key])
  useEffect(() => () => { release(held.current); held.current = null }, [])
  // 각 작업 상태가 그대로면 같은 객체를 돌려줘야 useSyncExternalStore가 다시 그리기를 멈춘다.
  const cache = useRef<{ key: string; states: JobEventsState[]; value: JobStates } | null>(null)
  const getSnapshot = useCallback((): JobStates => {
    const ids = JSON.parse(key) as string[]
    const states = ids.map((id) => baseUrl && token ? getJobStreamState(baseUrl, token, id) : initialJobEventsState)
    const cacheKey = JSON.stringify([baseUrl, token, key])
    const previous = cache.current
    if (previous && previous.key === cacheKey && previous.states.every((state, index) => state === states[index])) return previous.value
    const value = Object.fromEntries(ids.map((id, index) => [id, states[index]]))
    cache.current = { key: cacheKey, states, value }
    return value
  }, [baseUrl, token, key])
  const states = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  useEffect(() => { onUpdate?.(states) }, [onUpdate, states])
  return states
}

/** 오류로 끝난 작업 연결을 다시 연다(같은 작업 id를 다시 지켜볼 때). */
export function useJobRestart(): (jobId: string) => void {
  const sidecar = useSidecar()
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  return useCallback((jobId: string) => {
    if (baseUrl && token) restartJobStream(baseUrl, token, jobId)
  }, [baseUrl, token])
}
