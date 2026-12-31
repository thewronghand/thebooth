import { Button, Collapsible, Select } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useId, useRef, useState } from 'react'
import { runtimeVariantChoices, type RuntimeState, type RuntimeVariant } from '@shared/ipc'
import { CopyErrorInfo } from '@/features/errors/CopyErrorInfo'
import { InfoTip } from '@/components/InfoTip'
import { ProgressBar } from '@/components/ProgressBar'
import { cancelAndRetryRuntime, runtimeDisplay, runtimeDownloadNotice, variantName } from './runtimeDisplay'
import { bridge } from '@/lib/bridge'
import { IconAction } from '@/features/songs/IconAction'
import { useInterval } from '@/hooks/useInterval'

function RuntimeElapsed({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now())
  useInterval(() => setNow(Date.now()), 1000)
  return <p className="text-xs text-slate-500">경과 시간: {Math.max(0, Math.floor((now - startedAt) / 1000))}초</p>
}

function RuntimeLogs({ logs }: { logs: string[] }) {
  const [open, setOpen] = useState(false)
  return <div className="text-sm text-slate-600">
    <Button type="button" appearance="link" color="inherit" aria-expanded={open} leadingIcon={<Icon name="chevron-right" size={16} aria-hidden="true" className={`transition-transform ${open ? 'rotate-90' : ''}`} />} onClick={() => setOpen(!open)}>자세히</Button>
    <Collapsible open={open} unmountWhenClosed><pre className="ui-scrollbar mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs">{logs.join('\n')}</pre></Collapsible>
  </div>
}

export function RuntimePanel({ state }: { state: RuntimeState }) {
  const [actionError, setActionError] = useState<string | null>(null)
  const [restarting, setRestarting] = useState(false)
  const restartLock = useRef(false)
  const retrySelectId = useId()
  const [retryChoice, setRetryChoice] = useState<RuntimeVariant | null>(null)
  const startedAt = state.status === 'checking' || state.status === 'syncing' ? state.startedAt : null
  const display = runtimeDisplay(state)
  const notice = runtimeDownloadNotice(state)
  const logs = state.status === 'syncing' || state.status === 'failed' ? state.logs : []
  const variant = state.status === 'checking' ? undefined : state.variant
  const unsupportedGpu = 'unsupportedGpu' in state ? state.unsupportedGpu : undefined
  const stalled = state.status === 'syncing' && state.stage === 'installing' && state.stalled === true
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
    <section className="mt-4 space-y-3 rounded-2xl border border-slate-200 bg-surface p-5" aria-label="실행 환경">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-1.5"><h3 className="font-semibold">실행 환경</h3>{notice && <InfoTip label="실행 환경 구성 설명" description={notice} />}</div>
        <div className="flex shrink-0 gap-1">
          {state.status === 'failed' && <CopyErrorInfo />}
          {display.action && <IconAction label={display.action === 'cancel' ? '취소' : state.status === 'cancelled' ? '다시 시작' : '다시 시도'} icon={display.action === 'cancel' ? 'close' : 'reinstall'} disabled={restarting} onClick={() => {
            setActionError(null)
            const action = display.action === 'cancel' ? bridge().cancelRuntime()
              : canChoose && retryChoice ? bridge().retryRuntime(retryChoice) : bridge().retryRuntime()
            void action.catch(() => setActionError('요청을 처리하지 못했습니다. 다시 시도해 주세요.'))
          }} />}
        </div>
      </div>
      <p className="text-sm text-slate-700" role="status">{display.message}</p>
      {variant && <p className="text-sm text-slate-600">{variantName(variant)}</p>}
      {unsupportedGpu && <p className="text-sm text-slate-600" role="status">{unsupportedGpu} 그래픽카드는 GPU 처리를 지원하지 않아 CPU용으로 준비합니다.</p>}
      {(state.status === 'checking' || state.status === 'syncing') && <>
        <ProgressBar value={null} label="실행 환경 구성 진행 중" />
        {startedAt !== null && <RuntimeElapsed key={startedAt} startedAt={startedAt} />}
      </>}
      {stalled && <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        <p role="status">몇 분째 진행 신호가 없습니다. 설치가 멈췄을 수 있습니다. 네트워크 상태를 확인하거나 ‘취소 후 다시 시도’를 눌러 보세요.</p>
        <p>받기를 마친 패키지는 캐시에 남아 다시 시도할 때 재사용할 수 있습니다.</p>
        <Button size="small" variant="secondary" appearance="outlined" disabled={restarting} onClick={() => { void restart() }}>취소 후 다시 시도</Button>
      </div>}
      {logs.length > 0 && <RuntimeLogs logs={logs} />}
      {canChoose && <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor={retrySelectId}>다시 시도할 실행 환경</label>
        <Select id={retrySelectId} variant="box" size="small" containerProps={{ className: 'w-60' }} placeholder="지난 선택 그대로" value={shownChoice} options={retryChoices.map((value) => ({ value, label: variantName(value) }))} onValueChange={(value) => { const choice = retryChoices.find((item) => item === value); if (choice) setRetryChoice(choice) }} />
      </div>}
      {actionError && <p className="text-sm text-rose-700" role="alert">{actionError}</p>}
    </section>
  )
}
