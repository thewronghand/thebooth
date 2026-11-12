import { useCallback, useMemo, useState } from 'react'
import type { SidecarState } from '@shared/ipc'
import { useJob } from '@/hooks/useJob'
import { createApi, errorMessage } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'
import { JobProgress } from './JobProgress'
import { JobResult } from './JobResult'
import { MakeForm } from './MakeForm'
import { clearInputOutputs, initialMakeForm, initialStageHistory, makeDisplayState, makeRequest, recordMakeSnapshot, transitionMakeEngine, type MakeSessionState } from './makeLogic'

interface Props { active: boolean; sidecar: SidecarState }

export function MakeSession({ active, sidecar }: Props) {
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const engineKey = baseUrl && token ? JSON.stringify([baseUrl, token]) : null
  const api = useMemo(() => baseUrl && token ? createApi({ baseUrl, token }) : null, [baseUrl, token])
  const [form, setForm] = useState(initialMakeForm)
  const [session, setSession] = useState<MakeSessionState>(() => ({ engineKey, job: null, lastStatus: null, result: null, lost: false, history: initialStageHistory }))
  const [submittingFor, setSubmittingFor] = useState<string | null>(null)
  const [formError, setFormError] = useState<{ engineKey: string; message: string } | null>(null)
  const [cancelFor, setCancelFor] = useState<string | null>(null)
  const [cancelError, setCancelError] = useState<{ jobId: string; message: string } | null>(null)

  if (session.engineKey !== engineKey) {
    setSession(transitionMakeEngine(session, engineKey))
  }
  const currentJob = session.engineKey === engineKey ? session.job : null
  const onUpdate = useCallback((state: JobEventsState) => {
    const snapshot = state.snapshot
    if (snapshot) setSession((previous) => recordMakeSnapshot(previous, snapshot))
  }, [])
  // 탭이 바뀌어도 반복되는 저장 단계 사이의 진행과 종료 결과를 놓치지 않는다.
  const job = useJob(!session.result ? currentJob?.id ?? null : null, onUpdate)
  const display = makeDisplayState(currentJob?.id ?? null, job)

  async function submit(): Promise<void> {
    if (!api || !engineKey) return
    const key = engineKey
    const startedAt = Date.now()
    const request = makeRequest(form)
    const guide = form.guide
    const video = form.video
    setForm((previous) => ({ ...previous, inputChangedNotice: null }))
    setFormError(null)
    setSubmittingFor(key)
    try {
      const result = await api.makeJob(request)
      setSession((previous) => previous.engineKey === key
        ? { ...previous, job: { id: result.job_id, guide, video, startedAt }, lastStatus: null, result: null, lost: false, history: initialStageHistory }
        : previous)
    } catch (error) {
      setFormError({ engineKey: key, message: errorMessage(error, '작업을 시작할 수 없습니다.') })
    } finally {
      setSubmittingFor((previous) => previous === key ? null : previous)
    }
  }

  async function cancel(): Promise<void> {
    if (!api || !currentJob) return
    const id = currentJob.id
    setCancelFor(id)
    setCancelError(null)
    try { await api.cancelJob(id) }
    catch (error) {
      setCancelFor((previous) => previous === id ? null : previous)
      setCancelError({ jobId: id, message: errorMessage(error, '취소를 요청할 수 없습니다.') })
    }
  }

  function reset(clear: boolean): void {
    setSession((previous) => ({ ...previous, job: null, lastStatus: null, result: null, lost: false, history: initialStageHistory }))
    setFormError(null)
    setCancelFor(null)
    setCancelError(null)
    if (clear) setForm(clearInputOutputs)
  }

  if (!active) return null
  if (session.result) {
    return <JobResult snapshot={session.result} onSame={() => reset(false)} onNew={() => reset(true)} />
  }
  if (currentJob && (display === 'done' || display === 'failed' || display === 'cancelled') && job.snapshot) {
    return <JobResult snapshot={job.snapshot} onSame={() => reset(false)} onNew={() => reset(true)} />
  }
  if (currentJob) {
    return <JobProgress state={job} history={session.history} guide={currentJob.guide} video={currentJob.video} startedAt={currentJob.startedAt} cancelling={cancelFor === currentJob.id} cancelError={cancelError?.jobId === currentJob.id ? cancelError.message : null} onCancel={() => void cancel()} onSame={() => reset(false)} onNew={() => reset(true)} />
  }
  return <>
    {session.lost && <p className="mt-8 rounded-xl bg-amber-50 p-4 text-sm text-amber-800" role="alert">처리 엔진이 다시 시작되어 진행 상황을 잃었습니다.</p>}
    <MakeForm form={form} setForm={setForm} ready={Boolean(api)} submitting={Boolean(engineKey && submittingFor === engineKey)} error={formError?.engineKey === engineKey ? formError.message : null} onSubmit={() => void submit()} />
  </>
}
