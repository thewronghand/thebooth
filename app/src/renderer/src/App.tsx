import { Button } from '@thewrong/ui'
import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react'
import { PrepareSession } from '@/features/prepare/PrepareSession'
import { SongList } from '@/features/songs/SongList'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { defaultTitle, isSourceFile, SOURCE_EXTENSIONS } from '@/features/songs/songSetup'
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
  const [songId, setSongId] = useState<string | null>(null)
  const [firstMakeSongs, setFirstMakeSongs] = useState<ReadonlySet<string>>(() => new Set())
  const [addPending, setAddPending] = useState(false)
  const addRequest = useRef(false)
  const [message, setMessage] = useState<string | null>(null)
  const sidecar = useSidecar()
  const runtime = useRuntime()
  const view = appView(runtime, tab)
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const api = useMemo(() => baseUrl && token ? createApi({ baseUrl, token }) : null, [baseUrl, token])
  const sessionKey = baseUrl && token ? JSON.stringify([baseUrl, token]) : 'not-ready'
  useEffect(() => {
    const preventFileNavigation = (event: DragEvent) => event.preventDefault()
    window.addEventListener('dragover', preventFileNavigation)
    window.addEventListener('drop', preventFileNavigation)
    return () => {
      window.removeEventListener('dragover', preventFileNavigation)
      window.removeEventListener('drop', preventFileNavigation)
    }
  }, [])
  async function add(path: string): Promise<void> {
    if (!api || addRequest.current) return
    addRequest.current = true; setAddPending(true); setMessage(null)
    try { const song = await api.addSong(path, defaultTitle(path)); setFirstMakeSongs((current) => new Set(current).add(song.id)); setSongId(song.id); setTab('songs') }
    catch (reason) { setMessage(reason instanceof ApiError ? reason.message : '곡을 추가하지 못했습니다.') }
    finally { addRequest.current = false; setAddPending(false) }
  }
  async function chooseFile(): Promise<void> {
    if (addRequest.current) return
    try {
      const path = await window.thebooth.openFile({ title: '음원 파일 선택', filters: [{ name: '오디오·영상 파일', extensions: SOURCE_EXTENSIONS }] })
      if (path) await add(path)
    } catch { setMessage('파일을 선택하지 못했습니다.') }
  }
  function drop(event: ReactDragEvent<HTMLElement>): void {
    event.preventDefault()
    if (!view.showSongs || songId || addRequest.current || !api) return
    const file = event.dataTransfer.files[0]
    if (!file || !isSourceFile(file.name)) {
      setMessage('지원하는 오디오·영상 파일을 놓아 주세요.')
      return
    }
    try {
      const path = window.thebooth.pathForFile(file)
      if (path) void add(path)
      else setMessage('파일 경로를 확인할 수 없습니다.')
    } catch { setMessage('파일 경로를 확인할 수 없습니다.') }
  }
  return <div className="min-h-screen bg-slate-50 text-slate-900">
    <header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-5xl items-center justify-between gap-8 px-8 py-5">
      <div className="min-w-0"><p className="break-all text-xs font-semibold tracking-widest text-indigo-600">난이제TJ가내가원하는노래를넣어주길기다리지않겠어왜냐면내길은내힘으로찾아가는거니까</p><h1 className="mt-1 text-xl font-bold">나만의 노래방 연습</h1></div>
      <nav className="flex shrink-0 gap-2" aria-label="화면 선택"><Button disabled={!api || !view.showSongs || Boolean(songId) || addPending} onClick={() => void chooseFile()}>추가</Button><Button variant="secondary" appearance="outlined" onClick={() => { if (songId) setMessage(null); setTab('prepare') }}>준비</Button></nav>
    </div></header>
    <main className="mx-auto min-h-[calc(100vh-8rem)] max-w-5xl px-8 py-10" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
      {view.showRuntime && <><div className="flex items-center gap-4"><h2 className="text-2xl font-bold">준비</h2>{runtime.status === 'ready' && <Button size="small" variant="secondary" appearance="outlined" onClick={() => setTab('songs')}>{songId ? '돌아가기' : '곡 목록'}</Button>}</div><RuntimePanel state={runtime} /></>}
      {view.showEngine && <div className={view.showRuntime ? 'mt-6' : undefined}><EngineStatus canRebuild={canRebuildRuntime(runtime, sidecar)} /></div>}
      <PrepareSession key={sessionKey} active={view.showPrepare} sidecar={sidecar} />
      {message && <p className="mt-6 rounded-xl bg-amber-50 p-4 text-sm text-amber-900" role="alert">{message}</p>}
      {api && songId && <div hidden={!view.showSongs}><EditorContainer key={songId} api={api} id={songId} visible={view.showSongs} firstMakePending={firstMakeSongs.has(songId)} onFirstMake={() => setFirstMakeSongs((current) => current.has(songId) ? current : new Set(current).add(songId))} onFirstMakeDone={() => setFirstMakeSongs((current) => { if (!current.has(songId)) return current; const next = new Set(current); next.delete(songId); return next })} onBack={() => { setMessage(null); setSongId(null) }} onPrepare={() => { setMessage(null); setTab('prepare') }} /></div>}
      {view.showSongs && api && !songId && <SongList api={api} onOpen={(id) => { setMessage(null); setSongId(id) }} onPrepare={() => setTab('prepare')} />}
      {view.showSongs && !api && <p className="mt-8 text-sm text-slate-500">처리 엔진이 준비되면 곡을 확인할 수 있습니다.</p>}
    </main>
  </div>
}
