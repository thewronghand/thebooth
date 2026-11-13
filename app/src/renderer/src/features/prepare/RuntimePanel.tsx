import { Button } from '@thewrong/ui'
import { useEffect, useState } from 'react'
import type { RuntimeState } from '@shared/ipc'
import { ProgressBar } from '@/components/ProgressBar'
import { runtimeDisplay, runtimeDownloadNotice, variantLabel } from './runtimeDisplay'

export function RuntimePanel({ state }: { state: RuntimeState }) {
  const [now, setNow] = useState(() => Date.now())
  const [actionError, setActionError] = useState<string | null>(null)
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
      {logs.length > 0 && <details><summary className="cursor-pointer text-sm text-slate-600">자세히</summary><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs text-slate-600">{logs.join('\n')}</pre></details>}
      {display.action && <Button size="small" variant="secondary" appearance="outlined" onClick={() => {
        setActionError(null)
        const action = display.action === 'cancel' ? window.thebooth.cancelRuntime() : window.thebooth.retryRuntime()
        void action.catch(() => setActionError('요청을 처리하지 못했습니다. 다시 시도해 주세요.'))
      }}>{display.action === 'cancel' ? '취소' : state.status === 'cancelled' ? '다시 시작' : '다시 시도'}</Button>}
      {actionError && <p className="text-sm text-rose-700" role="alert">{actionError}</p>}
    </section>
  )
}
