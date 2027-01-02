import { useCallback, useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useJob } from '@/hooks/useJob'
import { useLatestRef } from '@/hooks/useLatestRef'
import { ApiError, errorMessage, type Api, type ExportRequest, type JobSnapshot, type Song, type Variant } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { timeout } from '@/lib/scheduler'
import { FinishedJobs } from './finishedJobs'
import { currentJobId } from './songLogic'

function viewOf(jobId: string | null, state: JobEventsState, lastJob: JobSnapshot | null | undefined, lastProxyJob: JobSnapshot | null | undefined): JobEventsState {
  const streamed = state.snapshot?.id === jobId ? state.snapshot : null
  const last = lastJob?.id === jobId ? lastJob : lastProxyJob?.id === jobId ? lastProxyJob : null
  return last && isTerminal(last.status) ? { ...state, snapshot: last, error: null } : { ...state, snapshot: streamed ?? last }
}

export function useSongController(api: Api, id: string, onSong?: (song: Song | null) => void) {
  const [song, setSongValue] = useState<Song | null>(null)
  const notify = useLatestRef(onSong)
  const live = useRef(false)
  const songRef = useRef<Song | null>(null)
  const current = useCallback(() => songRef.current, [])
  const [finished] = useState(() => new FinishedJobs())
  const setSongState = useCallback((loaded: Song | null) => {
    const value = loaded && finished.restore(api, loaded)
    songRef.current = value
    setSongValue(value)
    if (live.current) notify.current?.(value)
    return value
  }, [api, finished, notify])
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [requested, setRequested] = useState<string | null>(null)
  const [requestedKind, setRequestedKind] = useState<'make' | 'prepare' | 'export' | 'proxy' | null>(null)
  const [variants, setVariants] = useState<Variant[] | null>(null)
  const revision = useRef(0)
  const completed = useRef(new Set<string>())
  const inFlight = useRef(false)
  const setSong = useCallback((value: Song) => { revision.current += 1; setSongState(value) }, [setSongState])
  const refresh = useCallback((): Promise<Song | null> => {
    const sequence = ++revision.current
    return api.getSong(id).then((loaded) => {
      if (sequence !== revision.current) return null
      const value = setSongState(loaded) ?? loaded
      setError(null)
      setRequested((current) => current && (value.job?.job_id === current || value.last_job?.id === current || value.last_proxy_job?.id === current) ? null : current)
      return value
    }).catch((reason: unknown) => {
      if (sequence === revision.current) {
        if (reason instanceof ApiError && (reason.status === 404 || reason.status === 400)) setSongState(null)
        setError(errorMessage(reason, '곡을 불러오지 못했습니다.'))
      }
      return null
    })
  }, [api, id, setSongState])
  useAbortableEffect((signal) => {
    live.current = true
    void refresh()
    signal.addEventListener('abort', () => { live.current = false; revision.current += 1 })
  }, [refresh])
  const jobId = song ? currentJobId(song, requested) : requested
  const lastJob = song?.last_job
  const lastProxyJob = song?.last_proxy_job
  const refreshWhenFinished = useCallback((state: JobEventsState) => {
    const { snapshot } = viewOf(jobId, state, lastJob, lastProxyJob)
    if (!snapshot || snapshot.id !== jobId || !isTerminal(snapshot.status) || completed.current.has(snapshot.id)) return
    completed.current.add(snapshot.id)
    finished.remember(api, snapshot)
    void refresh()
  }, [api, finished, jobId, lastJob, lastProxyJob, refresh])
  const job = viewOf(jobId, useJob(jobId, refreshWhenFinished), lastJob, lastProxyJob)
  const { snapshot } = job
  const activeJobId = song?.job?.job_id
  useAbortableEffect((signal) => {
    if (!activeJobId) return
    const poll = () => timeout(() => void refresh().then(poll), 5000, signal)
    poll()
  }, [activeJobId, refresh])
  const update = useCallback(async (body: Parameters<Api['updateSong']>[1]) => {
    setError(null)
    try { const value = await api.updateSong(id, body); setSong(value); return value }
    catch (reason) { setError(errorMessage(reason, '곡 설정을 바꾸지 못했습니다.')); return null }
  }, [api, id, setSong])
  const start = useCallback(async (...args: [kind: 'make' | 'prepare'] | [kind: 'export', form: ExportRequest]) => {
    if (inFlight.current) return false
    inFlight.current = true; setPending(true); setError(null)
    try {
      const response = args[0] === 'export' ? await api.exportSong(id, args[1]) : args[0] === 'make' ? await api.makeSong(id) : await api.prepareSong(id)
      setRequested(response.job_id); setRequestedKind(args[0]); setVariants(args[0] === 'export' ? args[1].variants : null)
      await refresh()
      return true
    } catch (reason) { setError(errorMessage(reason, '작업을 시작하지 못했습니다.')); return false }
    finally { inFlight.current = false; setPending(false) }
  }, [api, id, refresh])
  const startProxy = useCallback(async () => {
    setError(null)
    try {
      const response = await api.startPreviewVideo(id)
      if ('job_id' in response) { setRequested(response.job_id); setRequestedKind('proxy') }
      await refresh(); return true
    } catch (reason) { setError(errorMessage(reason, '미리보기 영상을 만들지 못했습니다.')); return false }
  }, [api, id, refresh])
  const cancel = useCallback(async (target?: string) => {
    const jobToCancel = target ?? jobId
    if (!jobToCancel) return
    try { await api.cancelJob(jobToCancel) }
    catch (reason) { setError(errorMessage(reason, '취소를 요청하지 못했습니다.')) }
  }, [api, jobId])
  return { song, current, setSong, error, setError, pending, jobId, job, snapshot, jobKind: snapshot?.kind ?? song?.job?.kind ?? requestedKind, variants: variants ?? song?.export_defaults?.variants ?? [], refresh, update, start, startProxy, cancel }
}
