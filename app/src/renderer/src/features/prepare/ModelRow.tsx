import { useCallback, useRef, useState } from 'react'
import { ProgressBar } from '@/components/ProgressBar'
import { Spinner } from '@/components/Spinner'
import { useConfirm } from '@/components/useConfirm'
import { IconAction } from '@/features/songs/IconAction'
import { useJob } from '@/hooks/useJob'
import { useJobRestart } from '@/hooks/useJobs'
import { errorMessage, type Api, type Model } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { JOB_NOT_FOUND_MESSAGE } from '@/lib/jobStream'
import type { RefreshResult } from '@/lib/modelsContext'
import { canPullModel, downloadProgressLabel, formatSize, licenseLabel, licenseLink, modelDisplayState } from './modelDisplay'
import { ModelDetailList } from './ModelDetails'
import { bridge } from '@/lib/bridge'

interface Props {
  model: Model
  api: Api
  jobId?: string
  onJob: (modelId: string, jobId: string) => void
  onForget: (modelId: string, jobId: string) => void
  onCompleted: () => Promise<RefreshResult>
  revision: number
}

export function ModelRow({ model, api, jobId, onJob, onForget, onCompleted, revision }: Props) {
  const refreshedJob = useRef<string | null>(null)
  const pulling = useRef(false)
  const watched = useRef(new Set<string>())
  const [verification, setVerification] = useState<{ jobId: string; revision: number } | null>(null)
  const settle = useCallback((state: JobEventsState) => {
    if (!jobId) return
    const snapshot = state.snapshot?.id === jobId ? state.snapshot : null
    const finished = snapshot?.status === 'done' || snapshot?.status === 'failed' || snapshot?.status === 'cancelled'
    if (finished && refreshedJob.current !== jobId) {
      refreshedJob.current = jobId
      if (snapshot?.status === 'done') void onCompleted().then((result) => setVerification({ jobId, revision: result === 'ok' ? -1 : revision }))
      else void onCompleted()
    }
    if (snapshot && !isTerminal(snapshot.status) && !state.error) watched.current.add(jobId)
    else if (state.error === JOB_NOT_FOUND_MESSAGE && !watched.current.has(jobId)) onForget(model.id, jobId)
  }, [jobId, onCompleted, revision, onForget, model.id])
  const job = useJob(jobId ?? null, settle)
  const [requesting, setRequesting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [cancelForId, setCancelForId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const restart = useJobRestart()
  const { confirm, dialog } = useConfirm()
  const status = modelDisplayState(model, jobId, job, requesting)
  const snapshot = job.snapshot?.id === jobId ? job.snapshot : null

  async function pull(force: boolean): Promise<void> {
    if (pulling.current) return
    pulling.current = true
    setActionError(null)
    setRequesting(true)
    try {
      const result = await api.pullModel(model.id, force ? { force: true } : {})
      if (refreshedJob.current === result.job_id) refreshedJob.current = null
      watched.current.add(result.job_id)
      restart(result.job_id)
      onJob(model.id, result.job_id)
    } catch (error) {
      setActionError(errorMessage(error, force ? '모델을 다시 설치할 수 없습니다.' : '모델을 받을 수 없습니다.'))
      if (force) void onCompleted()
    } finally {
      pulling.current = false
      setRequesting(false)
    }
  }

  async function reinstall(): Promise<void> {
    if (!await confirm({ title: '모델 재설치', message: `${model.id} 모델 파일을 지우고 다시 받을까요? (${formatSize(model.size)})`, action: '재설치' })) return
    await pull(true)
  }

  async function remove(): Promise<void> {
    if (!await confirm({ title: '모델 삭제', message: `${model.id} 모델 파일(${formatSize(model.size)})을 지울까요? 다시 쓰려면 다시 설치해야 해요.`, action: '삭제' })) return
    setActionError(null)
    setDeleting(true)
    try {
      await api.deleteModel(model.id)
      if (jobId) onForget(model.id, jobId)
      await onCompleted()
    } catch (error) {
      setActionError(errorMessage(error, '모델을 지우지 못했습니다.'))
      void onCompleted()
    } finally {
      setDeleting(false)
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

  function openLicense(url: string): void {
    void bridge().openExternal(url).catch(() => setActionError('브라우저를 열지 못했습니다.'))
  }

  const working = snapshot?.status === 'queued' || snapshot?.status === 'running'
  const cancelling = Boolean(snapshot?.cancel_requested || (jobId && cancelForId === jobId))
  const progress = snapshot?.stage === 'download' && snapshot.progress !== null
    ? Math.max(0, Math.min(1, snapshot.progress)) : null
  const installed = model.installed && !working && !requesting && !deleting
  const installable = !model.installed && !deleting && canPullModel(status, jobId, verification, revision)
  const waiting = !working && !installed && !installable
  // 외부 제약: 스크린 리더는 문구와 함께 새로 마운트된 live region을 읽지 않을 수 있다.
  const announcement = deleting ? `${model.id} 삭제하는 중` : requesting ? `${model.id} 요청하는 중` : ''
  const link = licenseLink(model)

  return (
    <li className="py-4">
      {dialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h5 className="break-all font-semibold">{model.id}</h5>
          <p className="mt-1 text-sm text-slate-600">{model.description}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs text-slate-500">{formatSize(model.size)}</span>
          {working && <IconAction label="받기 취소" ariaLabel={`${model.id} 받기 취소`} icon="close" disabled={cancelling} onClick={() => void cancel()} />}
          {installed && <>
            <IconAction label="재설치" ariaLabel={`${model.id} 재설치`} icon="reinstall" onClick={() => void reinstall()} />
            <IconAction label="삭제" ariaLabel={`${model.id} 삭제`} icon="trash" danger onClick={() => void remove()} />
          </>}
          {installable && <IconAction label="설치" ariaLabel={`${model.id} 설치`} icon="plus" onClick={() => void pull(false)} />}
          <span role="status" className="sr-only">{announcement}</span>
          {waiting && <Spinner />}
        </div>
      </div>
      <ModelDetailList model={model} className="mt-2 text-xs text-slate-600" />
      <div className="mt-2 flex items-center gap-1 text-xs text-slate-500">
        <span>{licenseLabel(model)}</span>
        {link && <IconAction label="브라우저에서 열기" ariaLabel={`${model.id} 라이선스 열기`} icon="link" compact onClick={() => openLicense(link)} />}
      </div>
      {snapshot?.status === 'queued' && !job.error && <p className="mt-3 text-xs text-slate-500" role="status">대기 중</p>}
      {snapshot?.status === 'running' && !job.error && (
        <div className="mt-3 space-y-1">
          <ProgressBar value={progress} label={`${model.id} 받기 진행률`} />
          <p className="text-xs text-slate-500">{downloadProgressLabel(progress)}</p>
        </div>
      )}
      {status === 'failed' && <p className="mt-3 text-sm text-rose-700" role="alert">{snapshot?.error ?? '모델을 받지 못했습니다.'}</p>}
      {job.error && <p className="mt-3 text-sm text-rose-700" role="alert">{job.error}</p>}
      {actionError && <p className="mt-3 text-sm text-rose-700" role="alert">{actionError}</p>}
    </li>
  )
}
