import { Button } from '@thewrong/ui'
import { useEffect, useState } from 'react'
import { PrepareSession } from '@/features/prepare/PrepareSession'
import { MakeSession } from '@/features/make/MakeSession'
import { ApiError, createApi } from '@/lib/api'
import { useSidecar } from '@/lib/sidecarContext'

type Tab = 'prepare' | 'make'

function EngineStatus() {
  const sidecar = useSidecar()
  const [health, setHealth] = useState<{ baseUrl: string; version?: string; error?: string } | null>(null)
  const [restartError, setRestartError] = useState(false)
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
      <Button size="small" variant="secondary" appearance="outlined" onClick={() => {
        setRestartError(false)
        void window.thebooth.restartSidecar().catch(() => setRestartError(true))
      }}>다시 시작</Button>
      {restartError && <p>다시 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.</p>}
    </div>
  )
}

export default function App() {
  const [tab, setTab] = useState<Tab>('prepare')
  const sidecar = useSidecar()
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
          <div>
            <p className="text-xs font-semibold tracking-widest text-indigo-600">더부스</p>
            <h1 className="mt-1 text-xl font-bold">나만의 노래방 연습</h1>
          </div>
          <nav className="flex gap-2" aria-label="화면 선택">
            <Button variant={tab === 'prepare' ? 'primary' : 'secondary'} appearance={tab === 'prepare' ? 'filled' : 'outlined'} aria-current={tab === 'prepare' ? 'page' : undefined} onClick={() => setTab('prepare')}>준비</Button>
            <Button variant={tab === 'make' ? 'primary' : 'secondary'} appearance={tab === 'make' ? 'filled' : 'outlined'} aria-current={tab === 'make' ? 'page' : undefined} onClick={() => setTab('make')}>만들기</Button>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-8 py-10">
        <EngineStatus />
        <PrepareSession key={sessionKey} active={tab === 'prepare'} sidecar={sidecar} />
        <MakeSession active={tab === 'make'} sidecar={sidecar} />
      </main>
    </div>
  )
}
