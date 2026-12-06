import type { SelectOption } from '@thewrong/ui'
import { Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useJobs } from '@/hooks/useJobs'
import { errorMessage, type Api, type JobSnapshot, type Model } from '@/lib/api'
import { isTerminal } from '@/lib/jobEvents'

/** 모델 받기 작업 표(모델 목록 컨텍스트)와 목록 새로 고침. 환경 설정 모델 목록과 같은 표를 쓴다. */
export interface ModelPullBinding {
  jobs: Record<string, string>
  onJob: (modelId: string, jobId: string) => void
  refresh: () => Promise<boolean>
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
export function useModelInstalls(api: Api, binding: ModelPullBinding): ModelInstalls {
  const { jobs, onJob, refresh } = binding
  const [requesting, setRequesting] = useState<ReadonlySet<string>>(() => new Set())
  // 완료 뒤 목록을 다시 읽은 작업. 그 전까지는 "확인 중"으로 두고, 읽은 뒤에도 미설치면 다시 +를 준다.
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set())
  const [error, setError] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  // 이 화면에서 진행 중인 모습을 본 작업. 열기 전에 이미 끝난 작업의 실패·취소는 다시 알리지 않는다.
  const watched = useRef(new Set<string>())
  const handled = useRef(new Set<string>())
  const states = useJobs(Object.values(jobs))

  useEffect(() => {
    for (const [modelId, jobId] of Object.entries(jobs)) {
      const state = states[jobId]
      if (!state || handled.current.has(jobId)) continue
      const snapshot = state.snapshot?.id === jobId ? state.snapshot : null
      if (snapshot && !isTerminal(snapshot.status) && !state.error) { watched.current.add(jobId); continue }
      if (!snapshot && !state.error) continue
      handled.current.add(jobId)
      const seen = watched.current.has(jobId)
      if (snapshot?.status === 'done') {
        void refresh().finally(() => {
          setChecked((previous) => new Set(previous).add(jobId))
          if (seen) setAnnouncement(`${modelId} 설치를 마쳤어요`)
        })
        continue
      }
      // 실패·취소·연결 오류: 일부만 받았을 수 있어 설치 상태를 다시 읽는다.
      void refresh()
      if (!seen) continue
      // 작업 스트림(외부 구독)의 종료 상태를 안내 문구에 반영한다.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (state.error) setError(`${modelId}: ${state.error}`)
      else if (snapshot?.status === 'failed') setError(`${modelId}: ${snapshot.error ?? '모델을 받지 못했습니다.'}`)
      else setAnnouncement(`${modelId} 받기를 취소했어요`)
    }
  }, [jobs, states, refresh])

  function phaseOf(modelId: string): { phase: Phase; snapshot: JobSnapshot | null } {
    if (requesting.has(modelId)) return { phase: 'requesting', snapshot: null }
    const jobId = jobs[modelId]
    const state = jobId ? states[jobId] : undefined
    if (!jobId || !state || state.error) return { phase: 'idle', snapshot: null }
    const snapshot = state.snapshot?.id === jobId ? state.snapshot : null
    if (!snapshot) return { phase: 'connecting', snapshot }
    if (snapshot.status === 'queued' || snapshot.status === 'running') return { phase: snapshot.status, snapshot }
    if (snapshot.status === 'done' && !checked.has(jobId)) return { phase: 'checking', snapshot }
    return { phase: 'idle', snapshot }
  }

  async function install(modelId: string): Promise<void> {
    if (phaseOf(modelId).phase !== 'idle') return
    setError(null)
    setRequesting((previous) => new Set(previous).add(modelId))
    try {
      const result = await api.pullModel(modelId)
      onJob(modelId, result.job_id)
      setAnnouncement(`${modelId} 받는 중`)
    } catch (reason) {
      setError(`${modelId}: ${errorMessage(reason, '모델을 받을 수 없습니다.')}`)
    } finally {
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
