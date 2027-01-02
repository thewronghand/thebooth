import { Button } from '@thewrong/ui'
import { useState } from 'react'
import { ModalBoundary } from '@/features/errors/ModalBoundary'
import { CopyErrorInfo } from '@/features/errors/CopyErrorInfo'
import { ProgressBar } from '@/components/ProgressBar'
import { Spinner } from '@/components/Spinner'
import type { JobSnapshot, Variant } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'
import { outputGroups, outputPathParts, practiceFileIn, progressMessage, revealLabel } from './songOutput'
import { PhoneSendModal } from './PhoneSendModal'
import { AlignmentHelpButton, type OpenAlignmentHelp } from './AlignmentHelp'
import { AlignmentNotice } from './AlignmentNotice'
import { IconAction } from './IconAction'
import { bridge } from '@/lib/bridge'
import { useInterval } from '@/hooks/useInterval'

const stages: Record<string, string> = { load: '불러오기', separate: '보컬 분리', pitch: '음높이 추출', align: '가사 정렬', export: '내보내기', render: '영상 만들기', write: '저장', download: '받기', proxy: '미리보기 영상 만드는 중' }

function Elapsed({ createdAt }: { createdAt: string }) {
  const [now, setNow] = useState(() => Date.now())
  useInterval(() => setNow(Date.now()), 1000)
  const start = Date.parse(createdAt)
  if (!Number.isFinite(start)) return null
  const seconds = Math.max(0, Math.floor((now - start) / 1000))
  return <p className="text-xs text-slate-500">요청 후 경과 시간: {Math.floor(seconds / 60)}분 {seconds % 60}초</p>
}

export function SongJobProgress({ state, fallback, variants = [], onCancel, compact = false, onAlignmentHelp }: { state: JobEventsState; fallback: JobSnapshot | null; variants?: Variant[]; onCancel: () => void; compact?: boolean; onAlignmentHelp?: OpenAlignmentHelp }) {
  const [showError, setShowError] = useState<string | null>(null)
  const [sending, setSending] = useState<string | null>(null)
  const snapshot = state.snapshot ?? fallback
  const alignmentFailure = snapshot?.status === 'failed' && snapshot.detail?.kind === 'alignment' ? snapshot.detail : null
  const active = snapshot?.status === 'queued' || snapshot?.status === 'running'
  const [watched, setWatched] = useState<string | null>(null)
  if (active && snapshot?.kind === 'make' && snapshot.id !== watched) setWatched(snapshot.id)
  if (!snapshot && !state.error) return <p className="text-sm text-slate-500">작업 상태를 확인하는 중…</p>
  const groups = snapshot ? outputGroups(snapshot, variants) : []
  const folder = groups.length ? outputPathParts(groups[0].paths[0]).folder : ''
  const label = snapshot?.kind === 'export' ? '내보내기' : snapshot?.kind === 'proxy' ? '미리보기 영상' : snapshot?.kind === 'prepare' ? '곡 처리' : '만들기'
  const warning = snapshot?.result && typeof snapshot.result === 'object' && 'warning' in snapshot.result && typeof snapshot.result.warning === 'string' ? snapshot.result.warning : null
  if (compact && alignmentFailure) return snapshot?.id !== watched ? null : <div className="flex items-center gap-1 text-xs">
    <span role="alert" className="text-rose-700">가사 정렬 실패</span>
    {onAlignmentHelp && <AlignmentHelpButton failure={alignmentFailure} onOpen={onAlignmentHelp} />}
    <IconAction label="닫기" icon="close" dense onClick={() => setWatched(null)} />
  </div>
  const stage = snapshot?.stage ? stages[snapshot.stage] ?? snapshot.stage : '진행 중'
  const compactStage = snapshot?.kind === 'proxy' && snapshot.stage === 'proxy' ? '만드는 중' : stage !== label ? stage : snapshot?.progress === null ? '진행 중' : null
  if (compact) return <div className="flex flex-wrap items-center gap-2 text-xs" aria-label={`${label} 진행 상황`}>
    {active && <Spinner />}
    <span>{label} {!snapshot ? '상태 확인 실패' : snapshot.status === 'queued' ? '대기 중' : snapshot.status === 'running' ? [compactStage, snapshot.progress === null ? null : `${Math.round(snapshot.progress * 100)}%`].filter(Boolean).join(' ') : snapshot.status === 'done' ? '완료' : snapshot.status === 'failed' ? '실패' : '취소됨'}</span>
    {snapshot?.status === 'running' && <span className="w-24"><ProgressBar value={snapshot.progress} label={`${label} 진행률`} /></span>}
    {(state.error || snapshot?.error) && <span role="alert" className="text-rose-700">{state.error ?? snapshot?.error}</span>}
    {snapshot?.status === 'failed' && <CopyErrorInfo dense />}
    {warning && <span role="status" className="text-amber-700">{warning}</span>}
    {active && <IconAction label="취소" icon="close" danger disabled={snapshot?.cancel_requested} reason={snapshot?.cancel_requested ? '취소하는 중…' : null} onClick={onCancel} />}
  </div>
  async function show(path: string): Promise<void> {
    try { await bridge().showInFolder(path); setShowError(null) }
    catch { setShowError('파일 위치를 열 수 없습니다.') }
  }
  return <section className="space-y-3 rounded-xl bg-slate-50 p-4" aria-label={`${label} 진행 상황`}>
    <p className="flex items-center gap-2 text-sm font-semibold">{active && <Spinner />}{label} {!snapshot ? '상태 확인 실패' : snapshot.status === 'queued' ? '대기 중' : snapshot.status === 'running' ? '진행 중' : snapshot.status === 'done' ? '완료' : snapshot.status === 'failed' ? '실패' : '취소됨'}</p>
    {active && snapshot && <Elapsed createdAt={snapshot.created_at} />}
    {snapshot?.stage && snapshot.status === 'running' && <p className="text-sm text-slate-600">{stages[snapshot.stage]}</p>}
    {active && <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1"><ProgressBar value={snapshot?.status === 'running' ? snapshot.progress : null} label={`${label} 진행률`} /></div>
      {snapshot?.status === 'running' && snapshot.progress !== null && <span className="shrink-0 text-xs tabular-nums text-slate-500">{Math.round(snapshot.progress * 100)}%</span>}
      <IconAction label="취소" icon="close" danger quiet disabled={snapshot?.cancel_requested} reason={snapshot?.cancel_requested ? '취소하는 중…' : null} description={snapshot?.kind === 'export' ? '취소해도 완성된 파일은 남습니다.' : undefined} onClick={onCancel} />
    </div>}
    {snapshot && progressMessage(snapshot) && <p className="text-sm text-slate-600">{progressMessage(snapshot)}</p>}
    {state.error && <p className="text-sm text-rose-700" role="alert">{state.error}</p>}
    {snapshot?.error && !alignmentFailure && <div className="flex items-start justify-between gap-3"><p className="text-sm text-rose-700" role="alert">{snapshot.error}</p><CopyErrorInfo /></div>}
    {warning && <p className="text-sm text-amber-700" role="status">{warning}</p>}
    {alignmentFailure && <AlignmentNotice label="가사 정렬 실패" failure={alignmentFailure} logPath={alignmentFailure.log_path} onHelp={onAlignmentHelp} />}
    {groups.length > 0 && <><p className="text-sm font-medium">{snapshot?.status === 'done' ? '만들어진 파일' : '완성되어 남은 파일'}</p>{folder && <p className="break-all text-xs text-slate-500">저장 폴더: {folder}</p>}<ul className="space-y-2">{groups.map((group, index) => {
      const practiceFile = practiceFileIn(group)
      return <li key={`${group.label}-${index}`} className="flex items-start gap-3 rounded-lg bg-surface p-3"><div className="min-w-0 flex-1"><p className="text-sm font-semibold">{group.label}</p><ul className="mt-1 space-y-1">{group.paths.map((path) => <li key={path} className="break-all text-xs text-slate-600">{outputPathParts(path).name}</li>)}</ul></div><div className="flex shrink-0 items-center gap-2">{practiceFile && <IconAction label="폰으로 보내기" icon="qr" onClick={() => setSending(practiceFile)} />}<Button size="small" variant="secondary" appearance="outlined" onClick={() => void show(group.paths[0])}>{revealLabel(bridge().platform)}</Button></div></li>
    })}</ul></>}
    {showError && <p className="text-sm text-rose-700" role="alert">{showError}</p>}
    <ModalBoundary open={sending !== null} onClose={() => setSending(null)}><PhoneSendModal path={sending} onClose={() => setSending(null)} /></ModalBoundary>
  </section>
}
