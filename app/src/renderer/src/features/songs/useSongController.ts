import { useCallback, useEffect, useRef, useState } from 'react'
import { useJob } from '@/hooks/useJob'
import { ApiError, errorMessage, type Api, type ExportSettings, type Song, type Variant } from '@/lib/api'
import { isTerminal } from '@/lib/jobEvents'
import { currentJobId } from './songLogic'

// 목록과 편집기가 같은 조회 순번과 작업 추적 규칙을 사용한다.
export function useSongController(api: Api, id: string) {
  const [song, setSongState] = useState<Song | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [requested, setRequested] = useState<string | null>(null)
  const [requestedKind, setRequestedKind] = useState<'make' | 'export' | 'proxy' | null>(null)
  const [variants, setVariants] = useState<Variant[] | null>(null)
  const revision = useRef(0)
  const completed = useRef(new Set<string>())
  const inFlight = useRef(false)
  const setSong = useCallback((value: Song) => { revision.current += 1; setSongState(value) }, [])
  const refresh = useCallback(async () => {
    const sequence = ++revision.current
    try {
      const value = await api.getSong(id)
      if (sequence !== revision.current) return null
      setSongState(value); setError(null)
      setRequested((current) => current && (value.job?.job_id === current || value.last_job?.id === current || value.last_proxy_job?.id === current) ? null : current)
      return value
    } catch (reason) {
      if (sequence === revision.current) {
        if (reason instanceof ApiError && (reason.status === 404 || reason.status === 400)) setSongState(null)
        setError(errorMessage(reason, '곡을 불러오지 못했습니다.'))
      }
      return null
    }
  }, [api, id])
  useEffect(() => {
    // 외부 API 조회이며 상태 변경은 응답이 도착한 뒤에만 일어난다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
    return () => { revision.current += 1 }
  }, [refresh])
  const jobId = song ? currentJobId(song, requested) : requested
  const job = useJob(jobId)
  const streamed = job.snapshot?.id === jobId ? job.snapshot : null
  const last = song?.last_job?.id === jobId ? song.last_job : song?.last_proxy_job?.id === jobId ? song.last_proxy_job : null
  const snapshot = last && isTerminal(last.status) ? last : streamed ?? last
  useEffect(() => {
    if (!snapshot || snapshot.id !== jobId || !isTerminal(snapshot.status) || completed.current.has(snapshot.id)) return
    completed.current.add(snapshot.id)
    void refresh()
  }, [jobId, snapshot, refresh])
  const activeJobId = song?.job?.job_id
  useEffect(() => {
    if (!activeJobId) return
    let active = true
    let timer: number
    const poll = async () => { await refresh(); if (active) timer = window.setTimeout(() => void poll(), 5000) }
    timer = window.setTimeout(() => void poll(), 5000)
    return () => { active = false; window.clearTimeout(timer) }
  }, [activeJobId, refresh])
  const update = useCallback(async (body: Parameters<Api['updateSong']>[1]) => {
    setError(null)
    try { const value = await api.updateSong(id, body); setSong(value); return value }
    catch (reason) { setError(errorMessage(reason, '곡 설정을 바꾸지 못했습니다.')); return null }
  }, [api, id, setSong])
  const start = useCallback(async (...args: [kind: 'make'] | [kind: 'export', form: ExportSettings]) => {
    if (inFlight.current) return false
    inFlight.current = true; setPending(true); setError(null)
    try {
      const response = args[0] === 'make' ? await api.makeSong(id) : await api.exportSong(id, args[1])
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
  const cancel = useCallback(async () => {
    if (!jobId) return
    try { await api.cancelJob(jobId) }
    catch (reason) { setError(errorMessage(reason, '취소를 요청하지 못했습니다.')) }
  }, [api, jobId])
  return { song, setSong, error, setError, pending, jobId, job: { ...job, snapshot }, snapshot, jobKind: snapshot?.kind ?? song?.job?.kind ?? requestedKind, variants: variants ?? song?.export_defaults?.variants ?? [], refresh, update, start, startProxy, cancel }
}
