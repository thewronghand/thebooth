import { Button, Modal } from '@thewrong/ui'
import { useId, useState, type ReactNode } from 'react'
import type { ReleaseNotes, UpdateState } from '@shared/ipc'
import { ProgressBar } from '@/components/ProgressBar'
import { ModalBoundary } from '@/features/errors/ModalBoundary'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { bridge } from '@/lib/bridge'
import { ReleaseNotesList } from './ReleaseNotesList'
import { reportFailure } from '@shared/reportFailure'

type VisibleState = Exclude<UpdateState, { status: 'idle' | 'installing' }>

interface View {
  title: string
  body: ReactNode
  notes?: ReleaseNotes[]
  dismissLabel: string | null
  action: { label: string; run: () => Promise<void> } | null
}

function progress(label: string, value: number | null): ReactNode {
  return <div className="space-y-2">
    <div className="flex justify-between gap-4 text-slate-600"><span role="status">{label}</span>{value !== null && <span className="tabular-nums">{Math.floor(value * 100)}%</span>}</div>
    <ProgressBar value={value} label={label} />
  </div>
}

function viewOf(state: VisibleState): View {
  switch (state.status) {
    case 'checking': return { title: '업데이트 확인', body: progress('새 버전을 확인하는 중…', null), dismissLabel: '취소', action: null }
    case 'latest': return { title: '최신 버전이에요', body: state.notes.length === 0 && <p>thebooth {state.version}</p>, notes: state.notes, dismissLabel: '확인', action: null }
    case 'available': return {
      title: '새 버전이 나왔어요', body: <p>thebooth {state.version} <span className="text-slate-500">(지금 {state.current})</span></p>, notes: state.notes,
      dismissLabel: '나중에', action: { label: '업데이트', run: () => bridge().downloadUpdate() }
    }
    case 'downloading': return { title: '업데이트', body: progress(`thebooth ${state.version} 받는 중…`, state.progress), dismissLabel: '취소', action: null }
    case 'preparing': return { title: '업데이트', body: progress('설치 준비 중…', null), dismissLabel: null, action: null }
    case 'ready': return {
      title: '업데이트 준비가 끝났어요', body: <p role={state.message ? 'alert' : undefined}>{state.message ?? '다시 시작하면 새 버전으로 바뀝니다.'}</p>,
      dismissLabel: '나중에', action: { label: '다시 시작', run: () => bridge().installUpdate() }
    }
    case 'failed': return {
      title: '업데이트하지 못했어요', body: <p role="alert">{state.message}</p>,
      dismissLabel: '닫기', action: { label: '다시 시도', run: () => state.retry === 'check' ? bridge().checkUpdate() : bridge().downloadUpdate() }
    }
  }
}

function send(request: Promise<void>): void {
  void request.catch((error: unknown) => reportFailure('[update] 요청 실패', error))
}

export function UpdateBoundary({ children }: { children: ReactNode }) {
  return <ModalBoundary open onClose={() => send(bridge().dismissUpdate())}>{children}</ModalBoundary>
}

export function UpdateDialog() {
  const [state, setState] = useState<UpdateState>({ status: 'idle' })
  const [shown, setShown] = useState<VisibleState | null>(null)
  const bodyId = useId()
  if (state.status !== 'idle' && state.status !== 'installing' && shown !== state) setShown(state)
  useAbortableEffect((signal) => {
    let receivedUpdate = false
    const unsubscribe = bridge().onUpdate((next) => {
      receivedUpdate = true
      if (!signal.aborted) setState(next)
    })
    signal.addEventListener('abort', unsubscribe)
    void bridge().getUpdate().then((next) => {
      if (!signal.aborted && !receivedUpdate) setState(next)
    }).catch((error: unknown) => reportFailure('[update] 상태 확인 실패', error))
  }, [])
  const view = shown ? viewOf(shown) : null
  const dismiss = () => send(bridge().dismissUpdate())
  const action = view?.action
  return <div className="contents" onDragOver={(event) => { event.preventDefault(); event.stopPropagation() }} onDrop={(event) => { event.preventDefault(); event.stopPropagation() }}>
    <Modal isOpen={state.status !== 'idle' && state.status !== 'installing'} onClose={dismiss} dismissible={state.status !== 'downloading' && state.status !== 'preparing'} title={view?.title} widthPx={480} className="sm:max-h-[min(90vh,600px)]" describedBy={view?.body ? bodyId : undefined}
      footer={view && (view.dismissLabel !== null || action) ? <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
        {view.dismissLabel !== null && <Button type="button" variant="secondary" appearance="outlined" onClick={dismiss}>{view.dismissLabel}</Button>}
        {action && <Button type="button" onClick={() => send(action.run())}>{action.label}</Button>}
      </div> : undefined}>
      <div className="space-y-4 px-5 pb-5 text-sm">
        {view?.body && <div id={bodyId}>{view.body}</div>}
        {view?.notes && <ReleaseNotesList notes={view.notes} />}
      </div>
    </Modal>
  </div>
}
