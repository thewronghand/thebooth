import { useCallback, useSyncExternalStore } from 'react'
import { initialJobEventsState, type JobEventsState } from '@/lib/jobEvents'
import { getJobStreamState, subscribeJobStream } from '@/lib/jobStream'
import { useSidecar } from '@/lib/sidecarContext'

export function useJob(jobId: string | null, onUpdate?: (state: JobEventsState) => void): JobEventsState {
  const sidecar = useSidecar()
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const subscribe = useCallback((listener: () => void) => {
    if (!baseUrl || !token || !jobId) return () => {}
    return subscribeJobStream(baseUrl, token, jobId, () => {
      onUpdate?.(getJobStreamState(baseUrl, token, jobId))
      listener()
    })
  }, [baseUrl, token, jobId, onUpdate])
  const getSnapshot = useCallback(() => {
    if (!baseUrl || !token || !jobId) return initialJobEventsState
    return getJobStreamState(baseUrl, token, jobId)
  }, [baseUrl, token, jobId])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
