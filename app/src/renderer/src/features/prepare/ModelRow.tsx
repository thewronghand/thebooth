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
  /** 표에서 그 작업을 지운다(처리 엔진이 기록을 잃은 옛 작업). */
  onForget: (modelId: string, jobId: string) => void
  onCompleted: () => Promise<RefreshResult>
  revision: number
}

/**
 * 환경 설정 모델 목록의 한 줄. 오른쪽 버튼 묶음은 [용량] + 설치(+) 또는 재설치·삭제, 받는 중이면 진행률과 취소.
 * 설명(하는 일 / 어울리는 곡)은 펼친 채로, 라이선스는 "License – MIT"와 브라우저로 여는 링크 버튼.
 */
export function ModelRow({ model, api, jobId, onJob, onForget, onCompleted, revision }: Props) {
  const refreshedJob = useRef<string | null>(null)
  // 받기 요청을 보냈다. 상태(requesting)는 다음 렌더에야 보이므로 빠른 두 번 클릭은 이 ref로 막는다.
  const pulling = useRef(false)
  // 이 줄에서 진행 중인 모습을 봤거나 이 줄에서 시작한 작업. 본 적 없는 작업의 기록이 없으면(404) 옛 작업이라 표에서 지운다.
  // 정책: 지켜본 작업은 화면(인스턴스)마다 따로 센다. 만들기 창에서 지켜본 작업이 404가 되면 만들기 창은 오류를 한 번 보이고(그 안내는
  // 그 창 상태에 남는다), 이 줄은 본 적이 없으니 표에서 지운다. 표에서 빠져도 만들기 창의 안내·+ 상태는 그대로라 공유하지 않는다.
  const watched = useRef(new Set<string>())
  const [verification, setVerification] = useState<{ jobId: string; revision: number } | null>(null)
  const settle = useCallback((state: JobEventsState) => {
    if (!jobId) return
    const snapshot = state.snapshot?.id === jobId ? state.snapshot : null
    const finished = snapshot?.status === 'done' || snapshot?.status === 'failed' || snapshot?.status === 'cancelled'
    if (finished && refreshedJob.current !== jobId) {
      refreshedJob.current = jobId
      // 재설치는 받기 전에 파일을 지우므로 실패·취소로 끝나도 설치 상태를 다시 읽는다.
      if (snapshot?.status === 'done') void onCompleted().then((result) => setVerification({ jobId, revision: result === 'ok' ? -1 : revision }))
      else void onCompleted()
    }
    if (snapshot && !isTerminal(snapshot.status) && !state.error) watched.current.add(jobId)
    // 처리 엔진이 기록을 잃은 옛 작업은 "작업 기록을 찾을 수 없습니다." 줄을 남기지 않고 표에서 지운다(만들기 창과 같은 정리).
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
      // 진행 연결이 끊긴 뒤 다시 누르면 서버는 아직 받는 중인 같은 작업을 돌려준다. 그 연결을 다시 열어 처음부터 지켜본다(만들기 창과 같음).
      if (refreshedJob.current === result.job_id) refreshedJob.current = null
      watched.current.add(result.job_id)
      restart(result.job_id)
      onJob(model.id, result.job_id)
    } catch (error) {
      setActionError(errorMessage(error, force ? '모델을 다시 설치할 수 없습니다.' : '모델을 받을 수 없습니다.'))
      // 재설치는 받기 전에 파일을 지우므로 일부만 지운 채 실패했을 수 있다 — 설치 상태를 다시 읽는다.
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
      await onCompleted()
    } catch (error) {
      setActionError(errorMessage(error, '모델을 지우지 못했습니다.'))
      // 일부 파일만 지운 채 실패했을 수 있어 실패해도 설치 상태를 다시 읽는다.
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
  // 여러 파일로 구성된 모델은 각 파일을 받을 때 진행률이 다시 0부터 시작한다.
  const installed = model.installed && !working && !requesting && !deleting
  const installable = !model.installed && !deleting && canPullModel(status, jobId, verification, revision)
  // 요청·삭제 중, 작업 상태 확인 중, 받기를 마치고 목록을 다시 읽는 중에는 버튼 대신 회전 표시만 둔다.
  const waiting = !working && !installed && !installable
  // 회전 표시는 aria-hidden이라 스크린 리더에는 이 문구로 알린다. 라이브 리전은 행마다 항상 마운트해 두고 문구만 바꾼다
  // (새로 마운트되며 문구가 함께 들어오면 읽히지 않을 수 있다). 사용자가 누른 삭제·요청만 알리고,
  // 목록 재확인 등 "상태 확인 중"은 모든 행이 한꺼번에 알리게 되므로 알리지 않는다.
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
