import { Button } from '@thewrong/ui'
import { useEffect, useState } from 'react'
import { ProgressBar } from '@/components/ProgressBar'
import type { JobEventsState } from '@/lib/jobEvents'
import { makeStages, stageDisplay, stageLabels, type StageHistory } from './makeLogic'

interface Props {
  state: JobEventsState
  history: StageHistory
  guide: boolean
  video: boolean
  startedAt: number
  cancelling: boolean
  cancelError: string | null
  onCancel: () => void
  onNew: () => void
  onSame: () => void
}

function Elapsed({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1_000))
  return <p className="text-sm text-slate-500">요청 후 경과 시간: {Math.floor(seconds / 60)}분 {seconds % 60}초</p>
}

export function JobProgress({ state, history, guide, video, startedAt, cancelling, cancelError, onCancel, onNew, onSame }: Props) {
  const snapshot = state.snapshot
  const active = snapshot?.status === 'queued' || snapshot?.status === 'running'
  const requested = Boolean(cancelling || snapshot?.cancel_requested)
  const created = snapshot ? Date.parse(snapshot.created_at) : NaN
  const start = Number.isFinite(created) ? created : startedAt
  const stages = makeStages(guide, video)
  return (
    <section className="mt-8 space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
      <h2 className="text-xl font-bold">만들기 진행 상황</h2>
      <Elapsed startedAt={start} />
      {state.error && <p className="text-sm text-rose-700" role="alert">{state.error}</p>}
      {!snapshot && !state.error && <p className="text-sm text-slate-500">작업 상태를 확인하는 중…</p>}
      {snapshot?.status === 'queued' && <p className="text-sm text-slate-600">앞선 작업이 끝나면 시작합니다.</p>}
      {snapshot && <ol className="space-y-3">{stages.map((stage) => {
        const status = stageDisplay(stage, snapshot.stage, snapshot.status, history, stages)
        return <li key={stage} className="space-y-2">
          <div className="flex items-center justify-between text-sm"><span>{stageLabels[stage]}</span><span className={status === 'done' ? 'text-emerald-700' : 'text-slate-500'}>{status === 'done' ? '완료' : status === 'current' ? '진행 중' : '대기'}</span></div>
          {status === 'current' && snapshot.status === 'running' && <><ProgressBar value={snapshot.progress} label={`${stageLabels[stage]} 진행률`} />{snapshot.progress !== null && <p className="text-xs text-slate-500">{Math.round(Math.max(0, Math.min(1, snapshot.progress)) * 100)}%</p>}</>}
        </li>
      })}</ol>}
      {snapshot?.message && !requested && <p className="truncate text-sm text-slate-600" title={snapshot.message}>{snapshot.message}</p>}
      {requested && <p className="text-sm text-slate-600">취소 요청됨 — 지금 단계가 끝나면 멈춥니다.</p>}
      {cancelError && <p className="text-sm text-rose-700" role="alert">{cancelError}</p>}
      {active && <Button type="button" size="small" variant="danger" appearance="outlined" disabled={requested} onClick={onCancel}>{requested ? '취소하는 중…' : '취소'}</Button>}
      {state.error && <div className="flex flex-wrap gap-2"><Button type="button" variant="secondary" appearance="outlined" onClick={onSame}>같은 설정으로 다시</Button><Button type="button" onClick={onNew}>새로 만들기</Button></div>}
    </section>
  )
}
