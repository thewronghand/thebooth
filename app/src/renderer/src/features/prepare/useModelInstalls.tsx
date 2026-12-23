import type { SelectOption } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useCallback, useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useJobRestart, useJobs } from '@/hooks/useJobs'
import { errorMessage, type Api, type JobSnapshot, type Model } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { JOB_NOT_FOUND_MESSAGE } from '@/lib/jobStream'
import type { RefreshResult } from '@/lib/modelsContext'
import { timeout } from '@/lib/scheduler'

export interface ModelPullBinding {
  jobs: Record<string, string>
  onJob: (modelId: string, jobId: string) => void
  onForget: (modelId: string, jobId: string) => void
  refresh: () => Promise<RefreshResult>
}

export interface ModelInstalls {
  decorate: (option: SelectOption, model: Model | undefined) => SelectOption
  error: string | null
  announcement: string
}

type Phase = 'idle' | 'requesting' | 'connecting' | 'queued' | 'running' | 'checking'
type Checked = { modelId: string; refreshed: boolean; seen: boolean }

export const ANNOUNCE_DELAY_MS = 100

function statusText(phase: Phase, snapshot: JobSnapshot | null): string {
  if (phase === 'queued') return '대기 중'
  if (phase === 'checking') return '확인 중'
  if (phase === 'running') {
    const progress = snapshot?.stage === 'download' && snapshot.progress !== null ? Math.max(0, Math.min(1, snapshot.progress)) : null
    return progress === null ? '받는 중' : progress >= 1 ? '확인 중' : `${Math.round(progress * 100)}%`
  }
  return '준비 중'
}

export function useModelInstalls(api: Api, binding: ModelPullBinding, models: Model[] | null): ModelInstalls {
  const { jobs, onJob, onForget, refresh } = binding
  const [requesting, setRequesting] = useState<ReadonlySet<string>>(() => new Set())
  const [checked, setChecked] = useState<Readonly<Record<string, Checked>>>({})
  const [error, setError] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [pendingAnnouncement, setPendingAnnouncement] = useState<{ text: string } | null>(null)
  const watched = useRef(new Set<string>())
  const handled = useRef(new Set<string>())
  const [reported, setReported] = useState<ReadonlySet<string>>(() => new Set())
  const pulling = useRef(new Set<string>())
  const restart = useJobRestart()

  useAbortableEffect((signal) => {
    if (!pendingAnnouncement) return
    timeout(() => setAnnouncement(pendingAnnouncement.text), ANNOUNCE_DELAY_MS, signal)
  }, [pendingAnnouncement])

  const announce = useCallback((text: string): void => {
    // 외부 제약: 스크린 리더는 live region에 같은 문구를 다시 넣으면 읽지 않는다.
    setAnnouncement('')
    setPendingAnnouncement({ text })
  }, [])

  const settle = useCallback((states: Readonly<Record<string, JobEventsState>>) => {
    const done: Array<{ jobId: string; modelId: string; seen: boolean }> = []
    let reread = false
    for (const [modelId, jobId] of Object.entries(jobs)) {
      const state = states[jobId]
      if (!state || handled.current.has(jobId)) continue
      const snapshot = state.snapshot?.id === jobId ? state.snapshot : null
      if (snapshot && !isTerminal(snapshot.status) && !state.error) { watched.current.add(jobId); continue }
      if (!snapshot && !state.error) continue
      handled.current.add(jobId)
      const seen = watched.current.has(jobId)
      if (snapshot?.status === 'done') { done.push({ jobId, modelId, seen }); continue }
      if (!seen && state.error === JOB_NOT_FOUND_MESSAGE) { onForget(modelId, jobId); continue }
      reread = true
      if (!seen) continue
      if (state.error) setError(`${modelId}: ${state.error}`)
      else if (snapshot?.status === 'failed') setError(`${modelId}: ${snapshot.error ?? '모델을 받지 못했습니다.'}`)
      else announce(`${modelId} 받기를 취소했어요`)
    }
    if (!done.length && !reread) return
    void refresh().then((result) => {
      if (!done.length || result === 'stale') return
      const refreshed = result === 'ok'
      setChecked((previous) => {
        const next = { ...previous }
        for (const item of done) next[item.jobId] = { modelId: item.modelId, refreshed, seen: item.seen }
        return next
      })
    })
  }, [jobs, refresh, onForget, announce])
  const states = useJobs(Object.values(jobs), settle)

  const [judged, setJudged] = useState({ checked, models })
  if (judged.checked !== checked || judged.models !== models) {
    setJudged({ checked, models })
    const nextReported = new Set(reported)
    for (const [jobId, item] of Object.entries(checked)) {
      if (nextReported.has(jobId)) continue
      nextReported.add(jobId)
      if (!item.seen) continue
      const installed = item.refreshed && Boolean(models?.some((model) => model.id === item.modelId && model.installed))
      if (installed) announce(`${item.modelId} 설치를 마쳤어요`)
      else if (!item.refreshed) setError(`${item.modelId}: 받기는 끝났지만 모델 목록을 다시 읽지 못해 설치를 확인하지 못했습니다.`)
      else setError(`${item.modelId}: 받기는 끝났지만 설치된 것으로 확인되지 않았습니다.`)
    }
    if (nextReported.size !== reported.size) setReported(nextReported)
  }

  function phaseOf(modelId: string): { phase: Phase; snapshot: JobSnapshot | null } {
    if (requesting.has(modelId)) return { phase: 'requesting', snapshot: null }
    const jobId = jobs[modelId]
    const state = jobId ? states[jobId] : undefined
    if (!jobId || !state || state.error) return { phase: 'idle', snapshot: null }
    const snapshot = state.snapshot?.id === jobId ? state.snapshot : null
    if (!snapshot) return { phase: 'connecting', snapshot }
    if (snapshot.status === 'queued' || snapshot.status === 'running') return { phase: snapshot.status, snapshot }
    if (snapshot.status === 'done' && !(jobId in checked)) return { phase: 'checking', snapshot }
    return { phase: 'idle', snapshot }
  }

  async function install(modelId: string): Promise<void> {
    if (phaseOf(modelId).phase !== 'idle' || pulling.current.has(modelId)) return
    pulling.current.add(modelId)
    setError(null)
    setRequesting((previous) => new Set(previous).add(modelId))
    try {
      const result = await api.pullModel(modelId)
      const jobId = result.job_id
      handled.current.delete(jobId)
      setReported((previous) => { if (!previous.has(jobId)) return previous; const next = new Set(previous); next.delete(jobId); return next })
      watched.current.add(jobId)
      restart(jobId)
      onJob(modelId, jobId)
      announce(`${modelId} 받는 중`)
    } catch (reason) {
      setError(`${modelId}: ${errorMessage(reason, '모델을 받을 수 없습니다.')}`)
    } finally {
      pulling.current.delete(modelId)
      setRequesting((previous) => { const next = new Set(previous); next.delete(modelId); return next })
    }
  }

  function decorate(option: SelectOption, model: Model | undefined): SelectOption {
    if (!model || model.installed || !model.supported) return option
    const { phase, snapshot } = phaseOf(model.id)
    if (phase !== 'idle') return { ...option, status: statusText(phase, snapshot) }
    return { ...option, action: { label: '설치', icon: <Icon name="plus" aria-hidden="true" />, onAction: () => void install(model.id) } }
  }

  return { decorate, error, announcement }
}
