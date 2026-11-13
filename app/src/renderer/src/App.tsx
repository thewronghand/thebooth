import { Button } from '@thewrong/ui'
import { useEffect, useRef, useState } from 'react'
import { PrepareSession } from '@/features/prepare/PrepareSession'
import { MakeSession } from '@/features/make/MakeSession'
import { RuntimePanel } from '@/features/prepare/RuntimePanel'
import { appView, canRebuildRuntime, INITIAL_TAB, type Tab } from '@/features/prepare/appView'
import { ApiError, createApi } from '@/lib/api'
import { useSidecar } from '@/lib/sidecarContext'
import { useRuntime } from '@/lib/runtimeContext'

function EngineStatus({ canRebuild }: { canRebuild: boolean }) {
  const sidecar = useSidecar()
  const [health, setHealth] = useState<{ baseUrl: string; version?: string; error?: string } | null>(null)
  const [restartError, setRestartError] = useState(false)
  const [rebuildError, setRebuildError] = useState(false)
  const [rebuildPending, setRebuildPending] = useState(false)
  const rebuildRequest = useRef(false)
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null

  useEffect(() => {
    if (!baseUrl || !token) return
    let active = true
    void createApi({ baseUrl, token }).health().then((response) => {
      if (active) setHealth({ baseUrl, version: response.version })
    }).catch((error: unknown) => {
      if (active) setHealth({ baseUrl, error: error instanceof ApiError ? error.message : '처리 엔진 연결 상태를 확인할 수 없습니다.' })
    })
    return () => { active = false }
  }, [baseUrl, token])

  if (sidecar.status === 'starting') {
    return <p className="text-sm text-slate-500" role="status">처리 엔진을 시작하는 중…</p>
  }
  if (sidecar.status === 'ready') {
    const currentHealth = health?.baseUrl === baseUrl ? health : null
    return (
      <p className="flex items-center gap-2 text-sm text-slate-500" role="status">
        <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
        {currentHealth?.error ?? `처리 엔진 준비됨${currentHealth?.version ? ` · 버전 ${currentHealth.version}` : ''}`}
      </p>
    )
  }
  return (
    <div className="space-y-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900" role="alert">
      <p className="font-medium">{sidecar.status === 'failed' ? '처리 엔진에 문제가 생겼습니다.' : '처리 엔진이 예기치 않게 종료되었습니다.'}</p>
      {sidecar.status === 'failed' && <p>{sidecar.message}</p>}
      {sidecar.stderrTail.length > 0 && (
        <details>
          <summary className="cursor-pointer">오류 기록 보기</summary>
          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs">{sidecar.stderrTail.slice(-12).join('\n')}</pre>
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="small" variant="secondary" appearance="outlined" onClick={() => {
          setRestartError(false)
          void window.thebooth.restartSidecar().catch(() => setRestartError(true))
        }}>다시 시작</Button>
        {canRebuild && <Button size="small" variant="secondary" appearance="outlined" disabled={rebuildPending} onClick={() => {
          if (rebuildRequest.current) return
          rebuildRequest.current = true
          setRebuildPending(true)
          setRebuildError(false)
          void window.thebooth.rebuildRuntime().catch(() => setRebuildError(true)).finally(() => {
            rebuildRequest.current = false
            setRebuildPending(false)
          })
        }}>실행 환경 다시 구성</Button>}
      </div>
      {restartError && <p>다시 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.</p>}
      {rebuildError && <p>실행 환경을 다시 구성하지 못했습니다. 잠시 후 다시 시도해 주세요.</p>}
    </div>
  )
}

export default function App() {
  const [tab, setTab] = useState<Tab>(INITIAL_TAB)
  const sidecar = useSidecar()
  const runtime = useRuntime()
  const view = appView(runtime, tab)
  const sessionKey = sidecar.status === 'ready' ? JSON.stringify([sidecar.baseUrl, sidecar.token]) : 'not-ready'
  useEffect(() => {
    const preventFileNavigation = (event: DragEvent) => event.preventDefault()
    window.addEventListener('dragover', preventFileNavigation)
    window.addEventListener('drop', preventFileNavigation)
    return () => {
      window.removeEventListener('dragover', preventFileNavigation)
      window.removeEventListener('drop', preventFileNavigation)
    }
  }, [])
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-8 px-8 py-5">
          <div className="min-w-0">
            <p className="break-all text-xs font-semibold tracking-widest text-indigo-600">난이제TJ가내가원하는노래를넣어주길기다리지않겠어왜냐면내길은내힘으로찾아가는거니까</p>
            <h1 className="mt-1 text-xl font-bold">나만의 노래방 연습</h1>
          </div>
          <nav className="flex shrink-0 gap-2" aria-label="화면 선택">
            <Button variant={tab === 'prepare' ? 'primary' : 'secondary'} appearance={tab === 'prepare' ? 'filled' : 'outlined'} aria-current={tab === 'prepare' ? 'page' : undefined} onClick={() => setTab('prepare')}>준비</Button>
            <Button variant={tab === 'make' ? 'primary' : 'secondary'} appearance={tab === 'make' ? 'filled' : 'outlined'} aria-current={tab === 'make' ? 'page' : undefined} onClick={() => setTab('make')}>만들기</Button>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-8 py-10">
        {view.showRuntime && <>
          <h2 className="text-2xl font-bold">준비</h2>
          <RuntimePanel state={runtime} />
        </>}
        {view.showEngine && <div className={view.showRuntime ? 'mt-6' : undefined}><EngineStatus canRebuild={canRebuildRuntime(runtime, sidecar)} /></div>}
        <PrepareSession key={sessionKey} active={view.showPrepare} sidecar={sidecar} />
        {view.showMakeHelp && <p className="text-sm text-slate-600">준비 화면에서 실행 환경 구성을 먼저 마치세요.</p>}
        <MakeSession active={view.showMake} sidecar={sidecar} />
      </main>
    </div>
  )
}
