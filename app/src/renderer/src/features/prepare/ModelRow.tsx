import { Button } from '@thewrong/ui'
import { useEffect, useRef, useState } from 'react'
import { ProgressBar } from '@/components/ProgressBar'
import { useJob } from '@/hooks/useJob'
import { errorMessage, type Api, type Model } from '@/lib/api'
import { canPullModel, downloadProgressLabel, formatSize, modelDisplayState, purposeLabel } from './modelDisplay'

interface Props {
  model: Model
  api: Api
  jobId?: string
  onJob: (modelId: string, jobId: string) => void
  onCompleted: () => Promise<boolean>
  revision: number
}

export function ModelRow({ model, api, jobId, onJob, onCompleted, revision }: Props) {
  const job = useJob(jobId ?? null)
  const [requesting, setRequesting] = useState(false)
  const [cancelForId, setCancelForId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const refreshedJob = useRef<string | null>(null)
  const [verification, setVerification] = useState<{ jobId: string; revision: number } | null>(null)
  const status = modelDisplayState(model, jobId, job, requesting)
  const snapshot = job.snapshot?.id === jobId ? job.snapshot : null

  useEffect(() => {
    if (jobId && snapshot?.status === 'done' && refreshedJob.current !== jobId) {
      refreshedJob.current = jobId
      void onCompleted().then((ok) => setVerification({ jobId, revision: ok ? -1 : revision }))
    }
  }, [jobId, snapshot?.status, onCompleted, revision])

  async function pull(): Promise<void> {
    setActionError(null)
    setRequesting(true)
    try {
      const result = await api.pullModel(model.id)
      onJob(model.id, result.job_id)
    } catch (error) {
      setActionError(errorMessage(error, '모델을 받을 수 없습니다.'))
    } finally {
      setRequesting(false)
    }
  }

  async function cancel(): Promise<void> {
    if (!jobId) return
    setActionError(null)
    setCancelForId(jobId)
    try {
      await api.cancelJob(jobId)
    } catch (error) {
      setCancelForId(null)
      setActionError(errorMessage(error, '취소를 요청할 수 없습니다.'))
    }
  }

  const working = snapshot?.status === 'queued' || snapshot?.status === 'running'
  const cancelling = Boolean(snapshot?.cancel_requested || (jobId && cancelForId === jobId))
  const progress = snapshot?.stage === 'download' && snapshot.progress !== null
    ? Math.max(0, Math.min(1, snapshot.progress)) : null
  // 여러 파일로 구성된 모델은 각 파일을 받을 때 진행률이 다시 0부터 시작한다.

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-all text-base font-semibold">{model.id}</h3>
            <span className="rounded-full bg-indigo-50 px-2 py-1 text-xs font-medium text-indigo-700">{purposeLabel(model.purpose)}</span>
          </div>
          <p className="mt-2 text-sm text-slate-600">{model.description}</p>
          <p className="mt-3 text-xs text-slate-500">{formatSize(model.size)} · 라이선스: {model.license}</p>
        </div>
        <div className="shrink-0 text-sm">
          {status === 'unsupported' && <span className="text-slate-500">이 컴퓨터에서는 쓸 수 없음</span>}
          {status === 'installed' && <span className="font-medium text-emerald-700">설치됨</span>}
          {status === 'done' && <span className="font-medium text-emerald-700">받기 완료</span>}
          {status === 'requesting' && <span className="text-slate-500">받기 요청 중…</span>}
          {status === 'connecting' && <span className="text-slate-500">작업 상태 확인 중…</span>}
          {status === 'queued' && <span className="font-medium text-slate-600">대기 중</span>}
          {status === 'running' && <span className="font-medium text-indigo-700">받는 중</span>}
          {status === 'failed' && <span className="font-medium text-rose-700">실패</span>}
          {status === 'cancelled' && <span className="font-medium text-slate-600">취소됨</span>}
          {status === 'connection-error' && <span className="font-medium text-rose-700">작업 상태 확인 실패</span>}
        </div>
      </div>
      {snapshot?.status === 'running' && !job.error && (
        <div className="mt-4 space-y-2">
          <ProgressBar value={progress} label={`${model.id} 받기 진행률`} />
          <p className="text-xs text-slate-500">
            {downloadProgressLabel(progress)}
          </p>
        </div>
      )}
      {status === 'failed' && <p className="mt-3 text-sm text-rose-700" role="alert">{snapshot?.error ?? '모델을 받지 못했습니다.'}</p>}
      {job.error && <p className="mt-3 text-sm text-rose-700" role="alert">{job.error}</p>}
      {actionError && <p className="mt-3 text-sm text-rose-700" role="alert">{actionError}</p>}
      {canPullModel(status, jobId, verification, revision) && (
        <div className="mt-4"><Button size="small" aria-label={`${model.id} ${status === 'available' ? '받기' : '다시 받기'}`} onClick={() => void pull()}>{status === 'available' ? '받기' : '다시 받기'}</Button></div>
      )}
      {working && status !== 'unsupported' && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button size="small" variant="danger" appearance="outlined" aria-label={`${model.id} 취소`} disabled={cancelling} onClick={() => void cancel()}>{cancelling ? '취소하는 중…' : '취소'}</Button>
          <span className="text-xs text-slate-500">취소해도 받은 부분은 다음에 이어받을 수 있습니다.</span>
        </div>
      )}
    </article>
  )
}
