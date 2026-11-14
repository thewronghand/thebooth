import { Button } from '@thewrong/ui'
import { useEffect, useRef, useState } from 'react'
import type { RuntimeState } from '@shared/ipc'
import { ProgressBar } from '@/components/ProgressBar'
import { cancelAndRetryRuntime, runtimeDisplay, runtimeDownloadNotice, variantLabel } from './runtimeDisplay'

export function RuntimePanel({ state }: { state: RuntimeState }) {
  const [now, setNow] = useState(() => Date.now())
  const [actionError, setActionError] = useState<string | null>(null)
  const [restarting, setRestarting] = useState(false)
  const restartLock = useRef(false)
  const startedAt = state.status === 'checking' || state.status === 'syncing' ? state.startedAt : null
  useEffect(() => {
    if (startedAt === null) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [startedAt])
  const display = runtimeDisplay(state)
  const notice = runtimeDownloadNotice(state)
  const logs = state.status === 'syncing' || state.status === 'failed' ? state.logs : []
  const variant = state.status === 'checking' ? undefined : state.variant
  const elapsed = startedAt === null ? null : Math.max(0, Math.floor((now - startedAt) / 1000))
  const stalled = state.status === 'syncing' && state.stage === 'installing' && state.stalled === true

  const restart = async () => {
    if (restartLock.current) return
    restartLock.current = true
    setRestarting(true)
    setActionError(null)
    let released = false
    const release = () => {
      if (released) return
      released = true
      restartLock.current = false
      setRestarting(false)
    }
    try { await cancelAndRetryRuntime(window.thebooth, release) }
    catch { setActionError('요청을 처리하지 못했습니다. 다시 시도해 주세요.') }
    finally { release() }
  }

  return (
    <section className="mt-4 space-y-3 rounded-2xl border border-slate-200 bg-white p-5" aria-label="실행 환경">
      <h3 className="font-semibold">실행 환경</h3>
      <p className="text-sm text-slate-700" role="status">{display.message}</p>
      {variant && <p className="text-sm text-slate-600">{variantLabel(variant)}</p>}
      {(state.status === 'checking' || state.status === 'syncing') && <>
        {notice && <p className="text-sm text-slate-500">{notice}</p>}
        <ProgressBar value={null} label="실행 환경 구성 진행 중" />
        <p className="text-xs text-slate-500">경과 시간: {elapsed}초</p>
      </>}
      {stalled && <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        <p role="status">몇 분째 진행 신호가 없습니다. 설치가 멈췄을 수 있습니다. 네트워크 상태를 확인하거나 ‘취소 후 다시 시도’를 눌러 보세요.</p>
        <p>받기를 마친 패키지는 캐시에 남아 다시 시도할 때 재사용할 수 있습니다.</p>
        <Button size="small" variant="secondary" appearance="outlined" disabled={restarting} onClick={() => { void restart() }}>취소 후 다시 시도</Button>
      </div>}
      {logs.length > 0 && <details><summary className="cursor-pointer text-sm text-slate-600">자세히</summary><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs text-slate-600">{logs.join('\n')}</pre></details>}
      {display.action && <Button size="small" variant="secondary" appearance="outlined" disabled={restarting} onClick={() => {
        setActionError(null)
        const action = display.action === 'cancel' ? window.thebooth.cancelRuntime() : window.thebooth.retryRuntime()
        void action.catch(() => setActionError('요청을 처리하지 못했습니다. 다시 시도해 주세요.'))
      }}>{display.action === 'cancel' ? '취소' : state.status === 'cancelled' ? '다시 시작' : '다시 시도'}</Button>}
      {actionError && <p className="text-sm text-rose-700" role="alert">{actionError}</p>}
    </section>
  )
}
