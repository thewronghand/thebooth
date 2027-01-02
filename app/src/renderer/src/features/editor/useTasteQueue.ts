import { useCallback, useRef, useState } from 'react'
import { useJob } from '@/hooks/useJob'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type Api, type Song } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { centis } from './tasteSegment'
import type { TastePlayer } from './useTastePlayer'

type RowStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'
export interface TasteRow { status: RowStatus; start: number; progress: number | null; error: string | null }
type QueueItem = { modelId: string; start: number }
const rowKey = (modelId: string, start: number) => `${modelId}@${centis(start)}`

export function useTasteQueue(api: Api, song: Song, { dispatch, reload }: Pick<TastePlayer, 'dispatch' | 'reload'>) {
  const [rows, setRows] = useState<Record<string, TasteRow>>({})
  const queue = useRef<QueueItem[]>([])
  const [current, setCurrent] = useState<{ modelId: string; start: number; jobId: string; tasteId: string } | null>(null)
  const cancelAsked = useRef(false)
  const draining = useRef(false)
  const [requesting, setRequesting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const latestRef = useLatestRef({ current, runNext })
  const handled = useRef(new Set<string>())
  const preferResult = useCallback((tasteId: string) => dispatch({ type: 'prefer', tasteId }), [dispatch])
  const setRow = useCallback((modelId: string, at: number, row: Partial<TasteRow>) => setRows((old) => { const key = rowKey(modelId, at); return { ...old, [key]: { ...(old[key] ?? { status: 'waiting', start: at, progress: null, error: null }), ...row } } }), [])
  const onJob = useCallback((state: JobEventsState) => {
    const running = latestRef.current.current
    if (!running) return
    const snapshot = state.snapshot
    if (state.error) {
      if (handled.current.has(running.jobId)) return
      handled.current.add(running.jobId)
      setRow(running.modelId, running.start, { status: 'failed', error: state.error })
      void latestRef.current.runNext()
      return
    }
    if (!snapshot || snapshot.id !== running.jobId) return
    if (!isTerminal(snapshot.status)) {
      setRow(running.modelId, running.start, { status: 'running', progress: snapshot.stage === 'separate' ? snapshot.progress : null })
      return
    }
    if (handled.current.has(running.jobId)) return
    handled.current.add(running.jobId)
    if (snapshot.status === 'done') {
      setRow(running.modelId, running.start, { status: 'done', progress: 1 })
      preferResult(running.tasteId)
      void reload().then(() => latestRef.current.runNext())
    } else if (snapshot.status === 'cancelled') {
      void reload().then((items) => {
        const saved = items?.some((item) => item.taste_id === running.tasteId && item.valid)
        setRow(running.modelId, running.start, saved ? { status: 'done', progress: 1 } : { status: 'cancelled' })
        if (saved) preferResult(running.tasteId)
        return latestRef.current.runNext()
      })
    } else {
      setRow(running.modelId, running.start, { status: 'failed', error: snapshot.error ?? '맛보기에 실패했습니다.' })
      void latestRef.current.runNext()
    }
  }, [setRow, preferResult, reload, latestRef])
  useJob(current?.jobId ?? null, onJob)

  async function runNext(): Promise<void> {
    const item = queue.current.shift()
    if (!item) { draining.current = false; setCurrent(null); setCancelling(false); cancelAsked.current = false; return }
    draining.current = true
    setRow(item.modelId, item.start, { status: 'running', progress: null, error: null })
    setRequesting(true)
    try {
      const response = await api.startTaste(song.id, item.modelId, item.start)
      if (response.job_id === null) {
        setRow(item.modelId, item.start, { status: 'done', progress: 1 })
        await reload()
        preferResult(response.taste_id)
        setRequesting(false)
        await latestRef.current.runNext()
        return
      }
      setCurrent({ modelId: item.modelId, start: item.start, jobId: response.job_id, tasteId: response.taste_id })
      setRequesting(false)
      if (cancelAsked.current) { cancelAsked.current = false; void api.cancelJob(response.job_id).catch(() => {}) }
    } catch (reason) {
      setRow(item.modelId, item.start, cancelAsked.current ? { status: 'cancelled' } : { status: 'failed', error: errorMessage(reason, '맛보기를 시작하지 못했습니다.') })
      setRequesting(false)
      await latestRef.current.runNext()
    }
  }

  function enqueue(item: QueueItem): void {
    const same = (other: QueueItem | null) => other !== null && other.modelId === item.modelId && centis(other.start) === centis(item.start)
    if (same(current) || queue.current.some(same)) return
    setRow(item.modelId, item.start, { status: 'waiting', start: item.start, progress: null, error: null })
    queue.current.push(item)
    if (!draining.current) void runNext()
  }
  async function cancel(): Promise<void> {
    for (const item of queue.current.splice(0)) setRow(item.modelId, item.start, { status: 'cancelled' })
    if (requesting) { cancelAsked.current = true; setCancelling(true); return }
    if (!current) return
    setCancelling(true)
    await api.cancelJob(current.jobId).catch(() => undefined)
  }
  return {
    working: current !== null || requesting, cancelling, enqueue, cancel,
    rowAt: (modelId: string, start: number): TasteRow | undefined => rows[rowKey(modelId, start)]
  }
}
