import { useRef, useState } from 'react'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import type { Song } from '@/lib/api'

interface Options { visible: boolean; busy: boolean; makeOpen: boolean; onStartProxy?: () => Promise<boolean> }

export function lastProxyFailed(song: Pick<Song, 'job' | 'last_proxy_job'>): boolean {
  return !song.job && (song.last_proxy_job?.status === 'failed' || song.last_proxy_job?.status === 'cancelled')
}

export function useAutoProxy(song: Song, { visible, busy, makeOpen, onStartProxy }: Options): { failed: boolean; retry: () => void } {
  const [proxyFailureCycle, setProxyFailureCycle] = useState<string | null>(null)
  const proxyAttempted = useRef(false)
  const workCycle = song.job && song.job.kind !== 'proxy' ? song.job.job_id : song.last_job?.id ?? ''
  const proxyCycle = useRef(workCycle)
  const retryAfterWork = useRef(Boolean((song.job && song.job.kind !== 'proxy') || (song.last_job && song.last_proxy_job && song.last_job.created_at > song.last_proxy_job.created_at)))
  useApplyEffect(() => {
    if (proxyCycle.current !== workCycle) { proxyCycle.current = workCycle; proxyAttempted.current = false; retryAfterWork.current = true }
    if (song.job?.kind === 'proxy') { proxyAttempted.current = true; retryAfterWork.current = false; return }
    if (!visible || !song.source?.video || song.status.separation !== 'ready' || song.preview_video === 'ready' || busy || makeOpen || song.job || proxyAttempted.current || !onStartProxy) return
    if (song.last_proxy_job?.status === 'failed' && !retryAfterWork.current) return
    proxyAttempted.current = true
    retryAfterWork.current = false
    void onStartProxy().then((started) => { if (proxyCycle.current === workCycle) setProxyFailureCycle(started ? null : workCycle) })
  }, [visible, busy, makeOpen, workCycle, song.source?.video, song.status.separation, song.preview_video, song.job, song.last_proxy_job, onStartProxy])
  function retry(): void {
    if (!onStartProxy) return
    proxyAttempted.current = true; retryAfterWork.current = false
    void onStartProxy().then((started) => { if (proxyCycle.current === workCycle) setProxyFailureCycle(started ? null : workCycle) })
  }
  return {
    failed: song.preview_video !== 'ready' && (proxyFailureCycle === workCycle || lastProxyFailed(song)),
    retry
  }
}
