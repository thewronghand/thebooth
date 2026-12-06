import type { SelectOption } from '@thewrong/ui'
import { Plus } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { useAbortableTask } from '@/hooks/useAbortableTask'
import { useUnmount } from '@/hooks/useUnmount'
import { useJobRestart, useJobs } from '@/hooks/useJobs'
import { errorMessage, type Api, type JobSnapshot, type Model } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { JOB_NOT_FOUND_MESSAGE } from '@/lib/jobStream'
import type { RefreshResult } from '@/lib/modelsContext'

/** 모델 받기 작업 표(모델 목록 컨텍스트)와 목록 새로 고침. 환경 설정 모델 목록과 같은 표를 쓴다. */
export interface ModelPullBinding {
  jobs: Record<string, string>
  onJob: (modelId: string, jobId: string) => void
  /** 표에서 그 작업을 지운다(처리 엔진이 기록을 잃은 옛 작업). */
  onForget: (modelId: string, jobId: string) => void
  /** 더 새 읽기에 밀리면 그 결과를 따른다. 'stale'은 다시 연결 등으로 버려진 경우. */
  refresh: () => Promise<RefreshResult>
}

export interface ModelInstalls {
  /** 받을 수 있는 미설치 모델 항목에 + 설치 액션을, 받는 중이면 그 자리에 진행 상태를 붙인다. */
  decorate: (option: SelectOption, model: Model | undefined) => SelectOption
  /** 받기 요청·작업 실패 안내(role=alert로 보인다). 다시 +를 누르면 지운다. */
  error: string | null
  /** 받기 시작·완료·취소만 알리는 문구(진행률 숫자는 알리지 않는다). 항상 마운트한 live region에 넣는다. */
  announcement: string
}

type Phase = 'idle' | 'requesting' | 'connecting' | 'queued' | 'running' | 'checking'
/** 완료 뒤 목록을 다시 읽은 결과. 읽은 목록에서 실제로 설치됐는지 확인해 알린다. */
type Checked = { modelId: string; refreshed: boolean; seen: boolean }

/** 같은 문구를 다시 넣어도 낭독되도록 한 번 비운 뒤 이 시간 뒤에 넣는다. */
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

/**
 * 만들기 창 드롭다운의 모델 설치. 받기는 환경 설정 모델 줄(ModelRow)과 같은 흐름(api.pullModel → 작업 진행)이고
 * 작업 id를 같은 표에 적어 두 화면이 같은 작업을 보인다(서버도 받는 중인 모델은 같은 작업을 돌려준다).
 * 끝나면 목록을 새로 고쳐 선택할 수 있게 한다(자동 선택은 하지 않는다).
 */
export function useModelInstalls(api: Api, binding: ModelPullBinding, models: Model[] | null): ModelInstalls {
  const { jobs, onJob, onForget, refresh } = binding
  const [requesting, setRequesting] = useState<ReadonlySet<string>>(() => new Set())
  // 완료 뒤 목록을 다시 읽은 작업. 그 전까지는 "확인 중"으로 두고, 읽은 뒤에도 미설치면 다시 +를 준다.
  const [checked, setChecked] = useState<Readonly<Record<string, Checked>>>({})
  const [error, setError] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [judgedAnnouncement, setJudgedAnnouncement] = useState<{ text: string } | null>(null)
  // 이 화면에서 진행 중인 모습을 봤거나 이 화면에서 시작한 작업. 열기 전에 이미 끝난 작업의 결과는 다시 알리지 않는다.
  // 화면마다 따로 센다(ModelRow의 watched와 공유하지 않음). 404 정리 기준이 화면별인 이유는 ModelRow 주석 참고.
  const watched = useRef(new Set<string>())
  const handled = useRef(new Set<string>())
  const [reported, setReported] = useState<ReadonlySet<string>>(() => new Set())
  // 받기 요청을 보낸 모델. 상태(requesting)는 다음 렌더에야 보이므로 빠른 두 번 클릭은 이 ref로 막는다.
  const pulling = useRef(new Set<string>())
  const restart = useJobRestart()

  useUnmount(() => clearTimeout(announceTimer.current))

  const announce = useCallback((text: string): void => {
    // live region에 같은 문구를 다시 넣으면 바뀐 게 없어 읽히지 않으므로 비웠다가 넣는다.
    clearTimeout(announceTimer.current)
    setAnnouncement('')
    announceTimer.current = setTimeout(() => setAnnouncement(text), ANNOUNCE_DELAY_MS)
  }, [])

  // 같은 렌더에 끝난 것으로 보인 작업들(창을 열 때 등)은 목록을 한 번만 다시 읽는다. 다른 렌더에 끝난 작업은 따로 읽지만,
  // 앞선 읽기가 뒤 읽기에 밀리면 뒤 읽기 결과를 따르므로(modelsContext refresh) 확인 결과가 어긋나지 않는다.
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
      // 처리 엔진이 기록을 잃은 옛 작업(이 화면에서 본 적 없음)은 알리지 않고 표에서 지운다.
      if (!seen && state.error === JOB_NOT_FOUND_MESSAGE) { onForget(modelId, jobId); continue }
      // 실패·취소·연결 오류: 일부만 받았을 수 있어 설치 상태를 다시 읽는다.
      reread = true
      if (!seen) continue
      if (state.error) setError(`${modelId}: ${state.error}`)
      else if (snapshot?.status === 'failed') setError(`${modelId}: ${snapshot.error ?? '모델을 받지 못했습니다.'}`)
      else announce(`${modelId} 받기를 취소했어요`)
    }
    if (!done.length && !reread) return
    void refresh().then((result) => {
      // 버려진 읽기(처리 엔진 다시 연결)는 판정하지 않는다. 다시 연결하면 받기 작업 표도 비워진다.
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
  useAbortableTask(() => { if (judgedAnnouncement) announce(judgedAnnouncement.text) }, judgedAnnouncement)

  // 다시 읽은 목록에서 실제로 설치됐는지 보고 알린다. 목록을 못 읽었거나 여전히 미설치면 실패로 안내한다.
  const [judged, setJudged] = useState({ checked, models })
  if (judged.checked !== checked || judged.models !== models) {
    setJudged({ checked, models })
    const nextReported = new Set(reported)
    for (const [jobId, item] of Object.entries(checked)) {
      if (nextReported.has(jobId)) continue
      nextReported.add(jobId)
      if (!item.seen) continue
      const installed = item.refreshed && Boolean(models?.some((model) => model.id === item.modelId && model.installed))
      if (installed) setJudgedAnnouncement({ text: `${item.modelId} 설치를 마쳤어요` })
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
      // 진행 연결이 끊긴 뒤 다시 누르면 서버는 아직 받는 중인 같은 작업을 돌려준다. 그 작업을 처음부터 다시 지켜본다.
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
    // 설치된 모델은 고를 수 있고, 플랫폼에서 못 쓰는 모델은 서버가 받기를 거절하므로 액션을 주지 않는다.
    if (!model || model.installed || !model.supported) return option
    const { phase, snapshot } = phaseOf(model.id)
    if (phase !== 'idle') return { ...option, status: statusText(phase, snapshot) }
    return { ...option, action: { label: '설치', icon: <Plus aria-hidden="true" />, onAction: () => void install(model.id) } }
  }

  return { decorate, error, announcement }
}
