import { Button } from '@thewrong/ui'
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react'
import { PrepareSession } from '@/features/prepare/PrepareSession'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { createLeaveGuards } from '@/features/editor/leaveGuards'
import { showNotice } from '@/components/notice'
import { StartScreen } from '@/features/start/StartScreen'
import { useProjectOpen } from '@/features/start/useProjectOpen'
import { defaultTitle, isSourceFile } from '@/features/songs/songSetup'
import { useProjectCommands } from '@/hooks/useProjectCommands'
import { chooseProjectToOpen, closeWindow, isBoothFileName, proceedClose } from '@/lib/projectFile'
import { RuntimePanel } from '@/features/prepare/RuntimePanel'
import { appView, canRebuildRuntime, INITIAL_TAB, type Tab } from '@/features/prepare/appView'
import { ApiError, createApi, errorMessage } from '@/lib/api'
import { useSidecar } from '@/lib/sidecarContext'
import { useRuntime } from '@/lib/runtimeContext'
import { NOT_BOOTH_FILE_MESSAGE } from '@shared/ipc'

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

/** 열기 대화상자 실패 안내. 메인이 .booth가 아닌 파일을 거부한 경우와 그 밖의 실패를 나눈다. */
export function openDialogFailure(reason: unknown): string {
  return reason instanceof Error && reason.message.includes(NOT_BOOTH_FILE_MESSAGE)
    ? '.booth 프로젝트 파일만 열 수 있습니다. 프로젝트 파일을 골라 주세요.'
    : '열기 대화상자를 띄우지 못했습니다. 다시 시도해 주세요.'
}

const ENGINE_NOT_READY = '처리 엔진이 준비되면 프로젝트를 만들거나 열 수 있습니다.'

function logRejection(label: string): (reason: unknown) => void {
  return (reason) => console.error(`[project] ${label} 실패`, reason)
}

export default function App() {
  const [tab, setTab] = useState<Tab>(INITIAL_TAB)
  const [songId, setSongId] = useState<string | null>(null)
  const [firstMakeSongs, setFirstMakeSongs] = useState<ReadonlySet<string>>(() => new Set())
  const [createPending, setCreatePending] = useState(false)
  const createRequest = useRef(false)
  const [leaving, setLeaving] = useState(false)
  const leaveRequest = useRef(false)
  const [leaveGuards] = useState(createLeaveGuards)
  const [message, setMessage] = useState<string | null>(null)
  const sidecar = useSidecar()
  const runtime = useRuntime()
  const view = appView(runtime, tab)
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const api = useMemo(() => baseUrl && token ? createApi({ baseUrl, token }) : null, [baseUrl, token])
  const sessionKey = baseUrl && token ? JSON.stringify([baseUrl, token]) : 'not-ready'
  // 열거나 만들 때마다 올려 EditorContainer를 항상 다시 마운트한다. 같은 곡 id를 다시 열어(use_file 등) 작업 공간이
  // 파일 내용으로 바뀌었어도 옛 화면 상태가 남아 저장·PATCH로 되돌린 내용을 덮어쓰지 않게 한다.
  const [editorNonce, setEditorNonce] = useState(0)
  // 열기 오류는 열기 훅이 새 요청을 시작할 때 지우고, 성공하면 남지 않는다. 새로 만들기는 create에서 지운다.
  const openEditor = useCallback((id: string) => { setMessage(null); setSongId(id); setEditorNonce((value) => value + 1); setTab('songs') }, [])
  const opener = useProjectOpen(api, openEditor)
  const busy = createPending || opener.pending || leaving
  // 처리 엔진 준비 전이나 다른 요청 중에 들어온 열기 요청(Finder·시작 인자)은 순서대로 보관했다가 연다.
  const [queuedOpens, setQueuedOpens] = useState<readonly string[]>([])
  useEffect(() => {
    const preventFileNavigation = (event: DragEvent) => event.preventDefault()
    window.addEventListener('dragover', preventFileNavigation)
    window.addEventListener('drop', preventFileNavigation)
    return () => {
      window.removeEventListener('dragover', preventFileNavigation)
      window.removeEventListener('drop', preventFileNavigation)
    }
  }, [])
  const openPath = opener.open
  const openProject = useCallback((path: string) => { setMessage(null); return openPath(path) }, [openPath])
  /**
   * 편집기를 떠나는 모든 경로(시작 화면 돌아가기, 메뉴 새로 만들기·열기·닫기)의 공통 입구.
   * 열린 편집기가 있으면 떠나기 확인 체인을 거치고, 승인되면 next를 실행한다. 취소면 아무것도 하지 않는다.
   */
  async function leaveThen(next: () => void | Promise<void>): Promise<void> {
    if (!songId) { await next(); return }
    if (leaveRequest.current) return
    leaveRequest.current = true; setLeaving(true)
    // 환경 설정 화면에 있으면 편집기를 보여야 확인 창이 보인다. 취소하면 원래 화면으로 돌린다.
    const previousTab = tab
    setTab('songs')
    let decision: Awaited<ReturnType<typeof leaveGuards.confirm>>
    try { decision = await leaveGuards.confirm() }
    finally { leaveRequest.current = false; setLeaving(false) }
    if (decision !== true) {
      setTab(previousTab)
      if (typeof decision === 'object') showNotice(decision.blocked)
      return
    }
    await next()
  }
  const goStart = () => { setMessage(null); opener.clearError(); setSongId(null) }
  /** 열기 요청(Finder·메뉴 최근 항목). 처리 엔진이 없거나 다른 요청 중이면 대기열에 넣는다. */
  function requestOpen(path: string): void {
    if (!api || busy) { setQueuedOpens((current) => current.includes(path) ? current : [...current, path]); return }
    void leaveThen(() => openProject(path))
  }
  const requestOpenRef = useRef(requestOpen)
  useEffect(() => { requestOpenRef.current = requestOpen })
  const nextQueued = api && !busy ? queuedOpens[0] : undefined
  useEffect(() => {
    if (!nextQueued) return
    // 대기열 맨 앞 하나를 꺼내 연다. 여는 동안 busy가 되므로 나머지는 끝난 뒤 차례로 열린다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQueuedOpens((current) => current.slice(1))
    requestOpenRef.current(nextQueued)
  }, [nextQueued])
  /** 새 프로젝트. sourcePath가 있으면 그 음원을 넣어 만든다(끌어다 놓기). */
  async function create(sourcePath?: string): Promise<void> {
    if (!api || createRequest.current || opener.pending) return
    createRequest.current = true; setCreatePending(true); setMessage(null); opener.clearError()
    try {
      const song = sourcePath ? await api.addSong(sourcePath, defaultTitle(sourcePath)) : await api.createProject()
      if (sourcePath) setFirstMakeSongs((current) => new Set(current).add(song.id))
      openEditor(song.id)
    } catch (reason) { setMessage(errorMessage(reason, '새 프로젝트를 만들지 못했습니다.')) }
    finally { createRequest.current = false; setCreatePending(false) }
  }
  async function openDialog(): Promise<void> {
    if (!api) { setMessage(ENGINE_NOT_READY); return }
    if (busy) return
    let path: string | null
    try { path = await chooseProjectToOpen() }
    catch (reason) { setMessage(openDialogFailure(reason)); return }
    // 파일을 고른 뒤에 떠나기를 묻는다(대화상자를 취소하면 편집기를 그대로 둔다).
    if (path) await leaveThen(() => openProject(path))
  }
  useProjectCommands((command) => {
    switch (command.type) {
      // 처리 엔진이 없으면 떠나기 확인 전에 안내하고 멈춘다(확인하고 나서 만들지 못하는 일이 없게).
      case 'new': if (!api) setMessage(ENGINE_NOT_READY); else if (!busy) void leaveThen(() => create()); break
      case 'open': void openDialog(); break
      case 'open-path': requestOpen(command.path); break
      // 열린 프로젝트가 있으면 (확인 후) 시작 화면으로, 없으면 창을 닫는다(.booth 저장 확인은 T3에서 체인에 더한다).
      case 'close': if (songId) void leaveThen(goStart); else void closeWindow().catch(logRejection('창 닫기')); break
      // 아직 dirty를 보내지 않아 오지 않지만, 받으면 창이 영영 안 닫히지 않게 바로 진행한다.
      case 'close-request': void proceedClose().catch(logRejection('닫기 진행')); break
      case 'save': case 'save-as': break
    }
  })
  function drop(event: ReactDragEvent<HTMLElement>): void {
    event.preventDefault()
    if (!view.showSongs || songId || busy || !api) return
    const file = event.dataTransfer.files[0]
    const booth = file ? isBoothFileName(file.name) : false
    if (!file || (!booth && !isSourceFile(file.name))) {
      setMessage('.booth 프로젝트 파일이나 지원하는 오디오·영상 파일을 놓아 주세요.')
      return
    }
    try {
      const path = window.thebooth.pathForFile(file)
      if (!path) setMessage('파일 경로를 확인할 수 없습니다.')
      else if (booth) void openProject(path)
      else void create(path)
    } catch { setMessage('파일 경로를 확인할 수 없습니다.') }
  }
  const showPrepare = () => { setMessage(null); opener.clearError(); setTab('prepare') }
  const error = message ?? opener.error
  return <div className="min-h-screen bg-slate-50 text-slate-900">
    {opener.dialogs}
    <header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-5xl items-center justify-between gap-8 px-8 py-5">
      <div className="min-w-0"><p className="break-all text-xs font-semibold tracking-widest text-indigo-600">난이제TJ가내가원하는노래를넣어주길기다리지않겠어왜냐면내길은내힘으로찾아가는거니까</p><h1 className="mt-1 text-xl font-bold">나만의 노래방 연습</h1></div>
      {!view.showRuntime && <nav className="flex shrink-0 gap-2" aria-label="화면 선택"><Button variant="secondary" appearance="outlined" onClick={showPrepare}>환경 설정</Button></nav>}
    </div></header>
    <main className="mx-auto min-h-[calc(100vh-8rem)] max-w-5xl px-8 py-10" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
      {view.showRuntime && <><div className="flex items-center gap-4"><h2 className="text-2xl font-bold">환경 설정</h2>{runtime.status === 'ready' && <Button size="small" variant="secondary" appearance="outlined" onClick={() => setTab('songs')}>{songId ? '돌아가기' : '시작 화면'}</Button>}</div><RuntimePanel state={runtime} /></>}
      {view.showEngine && <div className={view.showRuntime ? 'mt-6' : undefined}><EngineStatus canRebuild={canRebuildRuntime(runtime, sidecar)} /></div>}
      <PrepareSession key={sessionKey} active={view.showPrepare} sidecar={sidecar} />
      {error && <p className="mt-6 rounded-xl bg-amber-50 p-4 text-sm text-amber-900" role="alert">{error}</p>}
      {api && songId && <div hidden={!view.showSongs}><EditorContainer key={`${songId}:${editorNonce}`} api={api} id={songId} visible={view.showSongs} firstMakePending={firstMakeSongs.has(songId)} onFirstMake={() => setFirstMakeSongs((current) => current.has(songId) ? current : new Set(current).add(songId))} onFirstMakeDone={() => setFirstMakeSongs((current) => { if (!current.has(songId)) return current; const next = new Set(current); next.delete(songId); return next })} registerLeaveGuard={leaveGuards.register} onBack={() => void leaveThen(goStart)} onPrepare={showPrepare} /></div>}
      {view.showSongs && api && !songId && <StartScreen api={api} busy={busy} onNew={() => void create()} onOpenDialog={() => void openDialog()} onOpenPath={(path) => void openProject(path)} onPrepare={showPrepare} />}
      {view.showSongs && !api && <div className="mt-8 flex flex-wrap items-center gap-3 text-sm text-slate-500"><p>{ENGINE_NOT_READY}</p><Button size="small" variant="secondary" appearance="outlined" onClick={showPrepare}>환경 설정</Button></div>}
    </main>
  </div>
}
