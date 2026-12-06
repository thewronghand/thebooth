import { Button, Select } from '@thewrong/ui'
import { useId, useRef, useState } from 'react'
import { runtimeVariantChoices, type RuntimeState, type RuntimeVariant } from '@shared/ipc'
import { ProgressBar } from '@/components/ProgressBar'
import { cancelAndRetryRuntime, runtimeDisplay, runtimeDownloadNotice, variantLabel, variantName } from './runtimeDisplay'
import { bridge } from '@/lib/bridge'
import { useInterval } from '@/hooks/useInterval'

function RuntimeElapsed({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now())
  useInterval(() => setNow(Date.now()), 1000)
  return <p className="text-xs text-slate-500">경과 시간: {Math.max(0, Math.floor((now - startedAt) / 1000))}초</p>
}

export function RuntimePanel({ state }: { state: RuntimeState }) {
  const [actionError, setActionError] = useState<string | null>(null)
  const [restarting, setRestarting] = useState(false)
  const restartLock = useRef(false)
  // 실패·취소 뒤 [다시 시도]에 쓸 실행 환경. 사용자가 고르기 전엔 null — 지난 선택(기록이 없으면 자동 판정)을 그대로 쓴다.
  const retrySelectId = useId()
  const [retryChoice, setRetryChoice] = useState<RuntimeVariant | null>(null)
  const startedAt = state.status === 'checking' || state.status === 'syncing' ? state.startedAt : null
  const display = runtimeDisplay(state)
  const notice = runtimeDownloadNotice(state)
  const logs = state.status === 'syncing' || state.status === 'failed' ? state.logs : []
  const variant = state.status === 'checking' ? undefined : state.variant
  const stalled = state.status === 'syncing' && state.stage === 'installing' && state.stalled === true
  // 고른 실행 환경으로 구성하다 실패·취소돼도 여기서 바꿔 다시 시도할 수 있다(선택지가 둘 이상일 때만 — Windows).
  const retryChoices = display.action === 'retry' ? runtimeVariantChoices(bridge().platform) : []
  const canChoose = retryChoices.length > 1
  const shownChoice = retryChoice ?? retryChoices.find((choice) => choice === variant) ?? ''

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
    try { await cancelAndRetryRuntime(bridge(), release) }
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
        {startedAt !== null && <RuntimeElapsed key={startedAt} startedAt={startedAt} />}
      </>}
      {stalled && <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        <p role="status">몇 분째 진행 신호가 없습니다. 설치가 멈췄을 수 있습니다. 네트워크 상태를 확인하거나 ‘취소 후 다시 시도’를 눌러 보세요.</p>
        <p>받기를 마친 패키지는 캐시에 남아 다시 시도할 때 재사용할 수 있습니다.</p>
        <Button size="small" variant="secondary" appearance="outlined" disabled={restarting} onClick={() => { void restart() }}>취소 후 다시 시도</Button>
      </div>}
      {logs.length > 0 && <details><summary className="cursor-pointer text-sm text-slate-600">자세히</summary><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs text-slate-600">{logs.join('\n')}</pre></details>}
      {canChoose && <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor={retrySelectId}>다시 시도할 실행 환경</label>
        {/* 기록된 선택이 있으면 그 값을, 없으면 자동 판정을 쓰므로 고르기 전 안내는 중립 문구로 둔다 */}
        <Select id={retrySelectId} variant="box" selectSize="small" containerProps={{ className: 'w-60' }} placeholder="지난 선택 그대로" value={shownChoice} options={retryChoices.map((value) => ({ value, label: variantName(value) }))} onChange={(value) => { const choice = retryChoices.find((item) => item === value); if (choice) setRetryChoice(choice) }} />
      </div>}
      {display.action && <Button size="small" variant="secondary" appearance="outlined" disabled={restarting} onClick={() => {
        setActionError(null)
        const action = display.action === 'cancel' ? bridge().cancelRuntime()
          : canChoose && retryChoice ? bridge().retryRuntime(retryChoice) : bridge().retryRuntime()
        void action.catch(() => setActionError('요청을 처리하지 못했습니다. 다시 시도해 주세요.'))
      }}>{display.action === 'cancel' ? '취소' : state.status === 'cancelled' ? '다시 시작' : '다시 시도'}</Button>}
      {actionError && <p className="text-sm text-rose-700" role="alert">{actionError}</p>}
    </section>
  )
}
