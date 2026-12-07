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

export function useJobs(jobIds: readonly string[], onUpdate?: (states: JobStates) => void): JobStates {
  const sidecar = useSidecar()
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const key = JSON.stringify([...new Set(jobIds)].sort())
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
    notify.current()
  }, [baseUrl, token, key])
  useEffect(() => () => { release(held.current); held.current = null }, [])
  // 외부 제약: useSyncExternalStore는 getSnapshot이 같은 객체를 돌려줘야 다시 그리기를 멈춘다.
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

export function useJobRestart(): (jobId: string) => void {
  const sidecar = useSidecar()
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  return useCallback((jobId: string) => {
    if (baseUrl && token) restartJobStream(baseUrl, token, jobId)
  }, [baseUrl, token])
}
