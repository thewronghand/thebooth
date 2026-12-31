import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { initialJobEventsState, type JobEventsState } from '@/lib/jobEvents'
import { getJobStreamState, subscribeJobStream } from '@/lib/jobStream'
import { useSidecar } from '@/lib/sidecarContext'
import { jobHome } from '@/lib/startedJobs'

export function useJob(jobId: string | null, onUpdate?: (state: JobEventsState) => void): JobEventsState {
  const sidecar = useSidecar()
  const connection = (jobId ? jobHome(jobId) : null) ?? (sidecar.status === 'ready' ? sidecar : null)
  const baseUrl = connection?.baseUrl ?? null
  const token = connection?.token ?? null
  const subscribe = useCallback((listener: () => void) => {
    if (!baseUrl || !token || !jobId) return () => {}
    return subscribeJobStream(baseUrl, token, jobId, listener)
  }, [baseUrl, token, jobId])
  const getSnapshot = useCallback(() => {
    if (!baseUrl || !token || !jobId) return initialJobEventsState
    return getJobStreamState(baseUrl, token, jobId)
  }, [baseUrl, token, jobId])
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  useEffect(() => { onUpdate?.(state) }, [onUpdate, state])
  return state
}
