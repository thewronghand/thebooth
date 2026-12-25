import { useRef, useState } from 'react'
import { CopyErrorInfo } from '@/features/errors/CopyErrorInfo'
import { IconAction } from '@/features/songs/IconAction'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { ApiError, createApi } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import { useSidecar } from '@/lib/sidecarContext'

export function EngineStatus({ canRebuild }: { canRebuild: boolean }) {
  const sidecar = useSidecar()
  const [health, setHealth] = useState<{ baseUrl: string; error?: string } | null>(null)
  const [restartError, setRestartError] = useState(false)
  const [rebuildError, setRebuildError] = useState(false)
  const [rebuildPending, setRebuildPending] = useState(false)
  const rebuildRequest = useRef(false)
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null

  useAbortableEffect((signal) => {
    if (!baseUrl || !token) return
    void createApi({ baseUrl, token }).health().then(() => {
      if (!signal.aborted) setHealth({ baseUrl })
    }).catch((error: unknown) => {
      if (!signal.aborted) setHealth({ baseUrl, error: error instanceof ApiError ? error.message : '처리 엔진 연결 상태를 확인할 수 없습니다.' })
    })
  }, [baseUrl, token])

  if (sidecar.status === 'starting') {
    return <p className="text-sm text-slate-500" role="status">처리 엔진을 시작하는 중…</p>
  }
  if (sidecar.status === 'ready') {
    const failure = health?.baseUrl === baseUrl ? health.error : undefined
    return failure ? <p className="text-sm text-rose-700" role="alert">{failure}</p> : null
  }
  const restart = () => {
    setRestartError(false)
    void bridge().restartSidecar().catch(() => setRestartError(true))
  }
  const rebuild = () => {
    if (rebuildRequest.current) return
    rebuildRequest.current = true
    setRebuildPending(true)
    setRebuildError(false)
    void bridge().rebuildRuntime().catch(() => setRebuildError(true)).finally(() => {
      rebuildRequest.current = false
      setRebuildPending(false)
    })
  }
  return (
    <div className="space-y-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
      <div className="flex items-start justify-between gap-3">
        <div role="alert" className="min-w-0 space-y-3">
          <p className="font-medium">{sidecar.status === 'failed' ? '처리 엔진에 문제가 생겼습니다.' : '처리 엔진이 예기치 않게 종료되었습니다.'}</p>
          {sidecar.status === 'failed' && <p>{sidecar.message}</p>}
        </div>
        <div className="flex shrink-0 gap-1">
          <CopyErrorInfo />
          <IconAction label="다시 시작" icon="reinstall" onClick={restart} />
          {canRebuild && <IconAction label="실행 환경 다시 구성" icon="rebuild" disabled={rebuildPending} reason={rebuildPending ? '다시 구성하는 중…' : null} onClick={rebuild} />}
        </div>
      </div>
      {sidecar.stderrTail.length > 0 && <pre className="ui-scrollbar max-h-60 overflow-auto whitespace-pre-wrap break-all text-xs">{sidecar.stderrTail.slice(-12).join('\n')}</pre>}
      {restartError && <p role="alert">다시 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.</p>}
      {rebuildError && <p role="alert">실행 환경을 다시 구성하지 못했습니다. 잠시 후 다시 시도해 주세요.</p>}
    </div>
  )
}
