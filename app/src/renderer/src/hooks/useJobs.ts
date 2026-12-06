import { useCallback, useRef, useSyncExternalStore } from 'react'
import { initialJobEventsState, type JobEventsState } from '@/lib/jobEvents'
import { getJobStreamState, subscribeJobStream } from '@/lib/jobStream'
import { useSidecar } from '@/lib/sidecarContext'

type JobStates = Readonly<Record<string, JobEventsState>>

/**
 * 여러 작업의 진행 상태를 한꺼번에 구독한다(useJob의 여러 개 판). 작업 id → 상태.
 * 같은 작업을 다른 화면이 구독해도 스트림은 하나다(jobStream이 공유).
 */
export function useJobs(jobIds: readonly string[]): JobStates {
  const sidecar = useSidecar()
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const key = JSON.stringify([...new Set(jobIds)].sort())
  // 각 작업 상태가 그대로면 같은 객체를 돌려줘야 useSyncExternalStore가 다시 그리기를 멈춘다.
  const cache = useRef<{ key: string; states: JobEventsState[]; value: JobStates } | null>(null)
  const subscribe = useCallback((listener: () => void) => {
    if (!baseUrl || !token) return () => {}
    const ids = JSON.parse(key) as string[]
    const stops = ids.map((id) => subscribeJobStream(baseUrl, token, id, listener))
    return () => { for (const stop of stops) stop() }
  }, [baseUrl, token, key])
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
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
