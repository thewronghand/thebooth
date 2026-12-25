import { Button } from '@thewrong/ui'
import { useCallback, useRef, useState, useSyncExternalStore, type DragEvent as ReactDragEvent } from 'react'
import { ModalBoundary } from '@/features/errors/ModalBoundary'
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import { CopyErrorInfo } from '@/features/errors/CopyErrorInfo'
import { SettingsModal, type SettingsTab } from '@/features/prepare/SettingsModal'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { createLeaveGuards, type LeaveDecision, type LeaveGuard, type LeaveReason, type RegisterLeaveGuard } from '@/features/editor/leaveGuards'
import { projectFileName, type ProjectHandle, type ProjectStatus, type RegisterProject } from '@/features/editor/projectSave'
import { AppIcon } from '@/components/AppIcon'
import { showNotice } from '@/components/notice'
import { WindowFit } from '@/components/WindowFit'
import { useChoice } from '@/components/useChoice'
import { StartScreen, type FolderGate } from '@/features/start/StartScreen'
import { useProjectOpen } from '@/features/start/useProjectOpen'
import { defaultTitle, isSourceFile } from '@/features/songs/songSetup'
import { useProjectCommands } from '@/hooks/useProjectCommands'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useEventListener } from '@/hooks/useEventListener'
import { useLatestRef } from '@/hooks/useLatestRef'
import { useUnmount } from '@/hooks/useUnmount'
import { cancelClose, chooseProjectToOpen, closeWindow, isBoothFileName, proceedClose, syncMigrating, syncProjectWindow, syncWindowLayout } from '@/lib/projectFile'
import { RuntimePanel } from '@/features/prepare/RuntimePanel'
import { appScreen, appView, canRebuildRuntime, windowLayoutOf } from '@/features/prepare/appView'
import { IconAction } from '@/features/songs/IconAction'
import { ApiError, createApi, errorMessage, type Api } from '@/lib/api'
import { useSidecar, useSidecarSubscribe } from '@/lib/sidecarContext'
import { useRuntime } from '@/lib/runtimeContext'
import { NOT_BOOTH_FILE_MESSAGE } from '@shared/ipc'
import { bridge } from '@/lib/bridge'
import { interval } from '@/lib/scheduler'
import { useVisualizerExports } from '@/features/editor/live/useVisualizerExports'
import { reportFailure } from '@shared/reportFailure'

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

export function openDialogFailure(reason: unknown): string {
  return reason instanceof Error && reason.message.includes(NOT_BOOTH_FILE_MESSAGE)
    ? '.booth 프로젝트 파일만 열 수 있습니다. 프로젝트 파일을 골라 주세요.'
    : '열기 대화상자를 띄우지 못했습니다. 다시 시도해 주세요.'
}

type LeaveOutcome = 'left' | 'cancelled' | 'blocked'

const ENGINE_NOT_READY = '처리 엔진이 준비되면 프로젝트를 만들거나 열 수 있습니다.'
const MIGRATING = '이전 곡을 옮기는 중이라 지금은 할 수 없어요. 옮기기가 끝난 뒤 다시 시도해 주세요.'
export const FOLDER_SETUP_FIRST = '먼저 저장 폴더를 정해 주세요. [이 위치로 시작]을 누른 뒤에 할 수 있어요.'
export const FOLDER_SETUP_QUEUED = '먼저 저장 폴더를 정해 주세요. 폴더를 정하면 파일을 엽니다.'
export const FOLDER_SETUP_RESUME = '먼저 저장 폴더를 정해 주세요. 폴더를 정하면 놓은 음원으로 새 프로젝트를 만듭니다.'
export const FOLDER_SETUP_QUEUED_WITH_SOURCE = '먼저 저장 폴더를 정해 주세요. 폴더를 정하면 파일을 엽니다. 함께 놓은 음원은 쓰지 않으니 필요하면 다시 놓아 주세요.'
export function droppedSourceNotice(path: string): string {
  return `다른 파일을 열어서 끌어다 놓은 음원(${projectFileName(path)})은 쓰지 않았어요. 필요하면 다시 놓아 주세요.`
}
export const RUNTIME_PENDING_OPEN = '실행 환경이 준비되면 파일을 엽니다.'
export const RUNTIME_PENDING_NEW = '실행 환경이 준비되면 다시 시도해 주세요.'
const LEAVE_FAILED = '닫기 확인 중 문제가 생겼어요. 다시 시도해 주세요.'
const HELD_CLOSE_POLL_MS = 250

function createApiCache(): (baseUrl: string, token: string) => Api {
  let last: { baseUrl: string; token: string; api: Api } | null = null
  return (baseUrl, token) => {
    if (last?.baseUrl !== baseUrl || last.token !== token) last = { baseUrl, token, api: createApi({ baseUrl, token }) }
    return last.api
  }
}

function folderGateOf(ready: boolean, editorOpen: boolean, showSongs: boolean, reported: FolderGate): FolderGate {
  return !ready || editorOpen ? false : showSongs ? reported : 'loading'
}

function logRejection(label: string): (reason: unknown) => void {
  return (reason) => reportFailure(`[project] ${label} 실패`, reason)
}

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general')
  const [songId, setSongIdState] = useState<string | null>(null)
  const songIdRef = useRef<string | null>(null)
  const [firstMakes] = useState(() => new Set<string>())
  const [createPending, setCreatePending] = useState(false)
  const createRequest = useRef(false)
  const [leaving, setLeaving] = useState(false)
  const leaveRequest = useRef(false)
  const [leaveGuards] = useState(createLeaveGuards)
  const project = useRef<ProjectHandle | null>(null)
  const releasing = useRef<{ guards: LeaveGuard[]; project: ProjectHandle | null } | null>(null)
  const setSongId = useCallback((id: string | null) => {
    releasing.current = { guards: leaveGuards.registered(), project: project.current }
    songIdRef.current = id; setSongIdState(id)
  }, [leaveGuards])
  const saveChoice = useChoice<'save' | 'discard'>()
  const [legacyDeferred, setLegacyDeferred] = useState(false)
  const [migrating, setMigrating] = useState(false)
  const migratingRef = useRef(false)
  function changeMigrating(running: boolean): void {
    migratingRef.current = running; setMigrating(running)
    void syncMigrating(running).catch(logRejection('옮기기 상태 알리기'))
    if (!running) drainRef.current()
  }
  const [reportedGate, setReportedGate] = useState<FolderGate>('loading')
  const [foldersDecided, setFoldersDecided] = useState(false)
  const reportedGateRef = useRef<FolderGate>('loading')
  const [message, setMessage] = useState<string | null>(null)
  const sidecar = useSidecar()
  const runtime = useRuntime()
  const view = appView(runtime)
  if (settingsOpen && runtime.status !== 'ready') setSettingsOpen(false)
  const baseUrl = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const token = sidecar.status === 'ready' ? sidecar.token : null
  const [apiFor] = useState(createApiCache)
  const api = baseUrl && token ? apiFor(baseUrl, token) : null
  const apiRef = useRef<Api | null>(api)
  useVisualizerExports(api, baseUrl, token)
  const sessionKey = baseUrl && token ? JSON.stringify([baseUrl, token]) : 'not-ready'
  const [editorNonce, setEditorNonce] = useState(0)
  const queuedSourceRef = useRef<string | null>(null)
  const [projectWindow, setProjectWindow] = useState<ProjectStatus | null>(null)
  const changeProjectWindow = useCallback((next: ProjectStatus | null) => {
    setProjectWindow((current) => current === next || (current && next && current.path === next.path && current.title === next.title && current.dirty === next.dirty) ? current : next)
  }, [])
  const openEditor = useCallback((id: string) => {
    setMessage(null); setSongId(id); setProjectWindow(null); setEditorNonce((value) => value + 1); setSettingsOpen(false)
    const dropped = queuedSourceRef.current
    if (dropped) { queuedSourceRef.current = null; showNotice(droppedSourceNotice(dropped)) }
  }, [setSongId])
  const opener = useProjectOpen(api, openEditor)
  const busy = createPending || opener.pending || leaving || migrating
  const released = (): boolean => {
    const pending = releasing.current
    if (pending && ((pending.project !== null && project.current === pending.project) || leaveGuards.registered().some((guard) => pending.guards.includes(guard)))) return false
    releasing.current = null
    return true
  }
  const busyNow = (): boolean => createRequest.current || opener.busy() || leaveRequest.current || migratingRef.current || !released()
  const folderGate = folderGateOf(api !== null, songId !== null, view.showSongs, reportedGate)
  const showSongsRef = useLatestRef(view.showSongs)
  const gateNow = (): FolderGate => folderGateOf(apiRef.current !== null, songIdRef.current !== null, showSongsRef.current, reportedGateRef.current)
  const queuedOpensRef = useRef<string[]>([])
  const changeFolderGate = (gate: FolderGate) => {
    const previous = gateNow()
    reportedGateRef.current = gate; setReportedGate(gate)
    if (gate === false) setFoldersDecided(true)
    if (previous === 'loading' && gateNow() === 'setup') {
      const queuedNotice = queuedOpensRef.current.length > 0 ? (queuedSourceRef.current !== null ? FOLDER_SETUP_QUEUED_WITH_SOURCE : FOLDER_SETUP_QUEUED) : queuedSourceRef.current !== null ? FOLDER_SETUP_RESUME : null
      if (queuedNotice) showNotice(queuedNotice)
    }
    drainRef.current()
  }
  const preventFileNavigation = (event: DragEvent) => event.preventDefault()
  useEventListener(window, 'dragover', preventFileNavigation)
  useEventListener(window, 'drop', preventFileNavigation)
  const editorUnsaved = useSyncExternalStore(leaveGuards.subscribe, leaveGuards.unsaved)
  const recordingLeft = useSyncExternalStore(recordingDesk.subscribe, () => recordingDesk.anyUnsaved() !== null)
  const windowState = songId ? projectWindow : null
  const windowOpen = windowState !== null
  const windowPath = windowState?.path ?? null
  const windowTitle = windowState?.title ?? null
  const windowDirty = windowState?.dirty ?? false
  const windowUnsaved = (windowOpen && editorUnsaved) || recordingLeft
  useApplyEffect(() => {
    void syncProjectWindow(windowOpen || windowUnsaved ? { path: windowPath, title: windowTitle, dirty: windowDirty, unsaved: windowUnsaved } : null).catch(logRejection('창 상태 맞추기'))
  }, [windowOpen, windowPath, windowTitle, windowDirty, windowUnsaved])
  const openPath = opener.open
  function openProject(path: string, target?: Api): Promise<void> { setMessage(null); return openPath(path, target).finally(() => drainRef.current()) }
  function projectLeaveBlocked(): string | null {
    return project.current?.saving() ? '프로젝트를 저장하는 중이라 지금은 이동할 수 없어요. 저장이 끝난 뒤 다시 시도해 주세요.' : null
  }
  async function confirmRecordingLeave(reason: LeaveReason): Promise<boolean> {
    const left = recordingDesk.anyUnsaved()
    if (left === null || leaveGuards.unsaved()) return true
    const close = reason === 'close'
    const choice = await saveChoice.choose({
      title: '녹음 버리기',
      message: `내보내지 않은 녹음을 버리고 ${close ? '닫을까요?' : '이동할까요?'}`,
      options: [{ value: 'discard', label: close ? '버리고 닫기' : '버리고 이동', primary: true }]
    })
    if (choice !== 'discard') return false
    recordingDesk.discard(left)
    return true
  }
  async function confirmProjectLeave(): Promise<LeaveDecision> {
    const handle = project.current
    if (!handle) return true
    const blocked = projectLeaveBlocked()
    if (blocked !== null) return { blocked }
    const status = handle.status()
    if (!status?.dirty) return true
    const name = status.path ? projectFileName(status.path) : status.title.trim() || '제목 없음'
    const choice = await saveChoice.choose({
      title: '저장하지 않은 변경',
      message: `"${name}"의 변경 내용을 프로젝트 파일에 저장할까요?`,
      note: status.path ? undefined : '아직 저장한 적 없는 프로젝트예요. 저장하면 저장할 위치를 고릅니다.',
      options: [{ value: 'discard', label: '저장 안 함' }, { value: 'save', label: '저장', primary: true }]
    })
    if (choice === 'save') return handle.save({ prepare: leaveGuards.settle })
    return choice === 'discard'
  }
  async function leaveThen(next: () => void | Promise<void>, reason: LeaveReason = 'navigate'): Promise<LeaveOutcome> {
    if (leaveRequest.current && songIdRef.current) return 'blocked'
    const outcome = await confirmLeave(next, reason)
    drainRef.current()
    return outcome
  }
  async function confirmLeave(next: () => void | Promise<void>, reason: LeaveReason): Promise<LeaveOutcome> {
    if (!songIdRef.current) { await next(); return 'left' }
    leaveRequest.current = true; setLeaving(true)
    const previousSettings = settingsOpen
    setSettingsOpen(false)
    let decision: LeaveDecision
    try { decision = await leaveGuards.confirm(async (asked) => await confirmRecordingLeave(asked) ? confirmProjectLeave() : false, reason, projectLeaveBlocked) }
    catch (reason) { reportFailure('[project] 떠나기 확인 실패', reason); decision = { blocked: LEAVE_FAILED } }
    finally { leaveRequest.current = false; setLeaving(false) }
    if (decision !== true) {
      setSettingsOpen(previousSettings)
      if (typeof decision === 'object') {
        if (decision.blocked) showNotice(decision.blocked)
        return 'blocked'
      }
      return 'cancelled'
    }
    await next()
    return 'left'
  }
  function leaveBlocked(): boolean {
    return leaveRequest.current || (project.current?.saving() ?? false) || leaveGuards.busy()
  }
  const leaveBlockedRef = useLatestRef(leaveBlocked)
  const heldClose = useRef<(() => void) | null>(null)
  function holdClose(): void {
    if (heldClose.current !== null) return
    const check = () => {
      if (leaveBlockedRef.current()) return
      heldClose.current?.(); heldClose.current = null
      void cancelClose().catch(logRejection('닫기 대기 비우기'))
    }
    heldClose.current = interval(check, HELD_CLOSE_POLL_MS)
    check()
  }
  useUnmount(() => heldClose.current?.())
  async function saveProject(as: boolean): Promise<void> {
    if (leaveRequest.current) return
    await project.current?.save({ as, prepare: leaveGuards.flush })
  }
  const goStart = () => { setMessage(null); opener.clearError(); setSongId(null) }
  function requestOpen(path: string): void {
    const gate = gateNow()
    const target = apiRef.current
    if (!target || (busy && busyNow()) || gate) {
      if (migratingRef.current) showNotice('이전 곡을 옮기는 중이에요. 옮기기가 끝나면 파일을 엽니다.')
      else if (gate === 'setup') showNotice(FOLDER_SETUP_QUEUED)
      else if (gate === 'loading' && target && !showSongsRef.current && !queuedOpensRef.current.includes(path)) showNotice(RUNTIME_PENDING_OPEN)
      if (!queuedOpensRef.current.includes(path)) queuedOpensRef.current = [...queuedOpensRef.current, path]
      return
    }
    void leaveThen(() => openProject(path, target))
  }
  const requestOpenRef = useLatestRef(requestOpen)
  function drain(): void {
    const target = apiRef.current
    if (!target || busyNow() || gateNow()) return
    const [nextOpen, ...rest] = queuedOpensRef.current
    if (nextOpen !== undefined) {
      queuedOpensRef.current = rest
      const dropped = queuedSourceRef.current
      if (dropped) { queuedSourceRef.current = null; showNotice(droppedSourceNotice(dropped)) }
      void leaveThen(() => openProject(nextOpen, target))
      return
    }
    const source = queuedSourceRef.current
    if (source !== null && !songIdRef.current) {
      queuedSourceRef.current = null
      void create(source, target)
    }
  }
  const drainRef = useLatestRef(drain)
  const registerProject = useCallback<RegisterProject>((handle) => {
    project.current = handle
    return () => {
      if (project.current === handle) project.current = null
      if (releasing.current) drainRef.current()
    }
  }, [drainRef])
  const registerLeaveGuard = useCallback<RegisterLeaveGuard>((guard) => {
    const registration = leaveGuards.register(guard)
    return Object.assign(() => {
      registration()
      if (releasing.current) drainRef.current()
    }, { changed: registration.changed })
  }, [leaveGuards, drainRef])
  const subscribeSidecar = useSidecarSubscribe()
  useAbortableEffect((signal) => {
    const unsubscribe = subscribeSidecar((next) => {
      apiRef.current = next.status === 'ready' ? apiFor(next.baseUrl, next.token) : null
      drainRef.current()
    })
    signal.addEventListener('abort', unsubscribe)
  }, [subscribeSidecar, apiFor, drainRef])
  async function create(sourcePath?: string, target: Api | null = apiRef.current): Promise<void> {
    if (!target || createRequest.current || opener.busy()) return
    createRequest.current = true; setCreatePending(true); setMessage(null); opener.clearError()
    try {
      const song = sourcePath ? await target.addSong(sourcePath, defaultTitle(sourcePath)) : await target.createProject()
      if (sourcePath) firstMakes.add(song.id)
      openEditor(song.id)
    } catch (reason) { setMessage(errorMessage(reason, '새 프로젝트를 만들지 못했습니다.')) }
    finally { createRequest.current = false; setCreatePending(false); drainRef.current() }
  }
  async function openDialog(): Promise<void> {
    if (!api) { setMessage(ENGINE_NOT_READY); return }
    if (migratingRef.current) { showNotice(MIGRATING); return }
    if (gateNow() === 'setup') { showNotice(FOLDER_SETUP_FIRST); return }
    if (busy) return
    let path: string | null
    try { path = await chooseProjectToOpen() }
    catch (reason) { setMessage(openDialogFailure(reason)); return }
    if (path) requestOpenRef.current(path)
  }
  useProjectCommands((command) => {
    if (migratingRef.current && (command.type === 'new' || command.type === 'close')) { showNotice(MIGRATING); return }
    if (command.type === 'new') {
      const gate = gateNow()
      if (gate === 'setup') { showNotice(FOLDER_SETUP_FIRST); return }
      if (gate === 'loading') { if (api && !view.showSongs) showNotice(RUNTIME_PENDING_NEW); return }
    }
    switch (command.type) {
      case 'new': if (!api) setMessage(ENGINE_NOT_READY); else if (!busy) void leaveThen(() => create()); break
      case 'open': void openDialog(); break
      case 'open-path': requestOpen(command.path); break
      case 'close': if (songId) void leaveThen(goStart); else void closeWindow().catch(logRejection('창 닫기')); break
      case 'close-request': void leaveThen(proceedClose, 'close').then((outcome) => { if (outcome === 'cancelled') return cancelClose(); if (outcome === 'blocked') holdClose() }).catch(logRejection('닫기 처리')); break
      case 'save': void saveProject(false); break
      case 'save-as': void saveProject(true); break
    }
  })
  function drop(event: ReactDragEvent<HTMLElement>): void {
    event.preventDefault()
    if (migratingRef.current) { showNotice(MIGRATING); return }
    const gate = gateNow()
    if (gate === 'setup') { showNotice(FOLDER_SETUP_FIRST); return }
    if (!view.showSongs || settingsOpen || songId || busy || !api) return
    const file = event.dataTransfer.files[0]
    const booth = file ? isBoothFileName(file.name) : false
    if (!file || (!booth && !isSourceFile(file.name))) {
      setMessage('.booth 프로젝트 파일이나 지원하는 오디오·영상 파일을 놓아 주세요.')
      return
    }
    try {
      const path = bridge().pathForFile(file)
      if (!path) setMessage('파일 경로를 확인할 수 없습니다.')
      else if (gate === 'loading' && booth) requestOpen(path)
      else if (gate === 'loading') queuedSourceRef.current = path
      else if (booth) void openProject(path)
      else void create(path)
    } catch { setMessage('파일 경로를 확인할 수 없습니다.') }
  }
  const showSettings = (tab: SettingsTab) => {
    if (migratingRef.current) { showNotice(MIGRATING); return }
    const gate = gateNow()
    if (gate === 'setup') { showNotice(FOLDER_SETUP_FIRST); return }
    if (gate === 'loading') return
    setMessage(null); opener.clearError(); setSettingsTab(tab); setSettingsOpen(true)
  }
  const showGeneral = () => showSettings('general')
  const showEnvironment = () => showSettings('environment')
  const error = message ?? opener.error
  const editorVisible = view.showSongs && !settingsOpen
  const screen = appScreen(runtime, sidecar, songId !== null)
  const [revealed, setRevealed] = useState(false)
  const layout = windowLayoutOf(screen, runtime, sidecar, { folderGate, foldersDecided, revealed, settingsOpen: settingsOpen && view.showSongs })
  if (layout !== 'splash' && !revealed) setRevealed(true)
  useApplyEffect(() => {
    void syncWindowLayout(layout).catch(logRejection('창 배치 맞추기'))
  }, [layout])
  const settingsModal = <ModalBoundary open={settingsOpen && view.showSongs} onClose={() => setSettingsOpen(false)}><SettingsModal key={sessionKey} tab={settingsTab} onTabChange={setSettingsTab} open={settingsOpen && view.showSongs} onClose={() => setSettingsOpen(false)} runtime={runtime} sidecar={sidecar} projectOpen={songId !== null} /></ModalBoundary>
  const errorAlert = error && <p className="mt-6 rounded-xl bg-amber-50 p-4 text-sm text-amber-900" role="alert">{error}</p>
  if (screen === 'prepare') return <div className="ui-scrollbar h-(--view-height) overflow-y-auto bg-surface text-slate-900">
    {opener.dialogs}
    {saveChoice.dialog}
    <WindowFit layout="setup">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-slate-200 bg-surface px-8 py-5">
        <AppIcon className="size-10 shrink-0" />
        <h1 className="min-w-0 flex-1 text-xl font-bold">thebooth</h1>
        {view.showSongs && <IconAction label="환경 설정" icon="settings" onClick={showGeneral} />}
      </header>
      <main className="px-8 py-6">
        {view.showRuntime && <><h2 className="text-lg font-bold">실행 환경 준비</h2><RuntimePanel state={runtime} /></>}
        {view.showEngine && <EngineStatus canRebuild={canRebuildRuntime(runtime, sidecar)} />}
        {settingsModal}
        {errorAlert}
      </main>
    </WindowFit>
  </div>
  if (screen === 'start' && api) return <main className="h-(--view-height) bg-surface text-slate-900" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
    {opener.dialogs}
    {saveChoice.dialog}
    {settingsModal}
    {error && <p className="fixed inset-x-4 bottom-4 z-10 mx-auto max-w-lg rounded-xl bg-amber-50 p-4 text-sm text-amber-900 shadow-lg" role="alert">{error}</p>}
    <StartScreen api={api} busy={busy} onNew={() => void create()} onOpenDialog={() => void openDialog()} onOpenPath={(path) => void openProject(path)} onSettings={showGeneral} onPrepare={showEnvironment} legacyDeferred={legacyDeferred} onDeferLegacy={() => setLegacyDeferred(true)} onOpenSong={(id) => { if (!busy) openEditor(id) }} onMigratingChange={changeMigrating} onFolderSetupChange={changeFolderGate} />
  </main>
  return <div className="min-h-(--view-height) bg-surface text-slate-900">
    {opener.dialogs}
    {saveChoice.dialog}
    <header><div className="mx-auto flex max-w-5xl items-start justify-between gap-8 px-8 pt-8">
      <div className="flex min-w-0 items-center gap-3">
        <AppIcon className="size-10 shrink-0" />
        <div className="min-w-0"><h1 className="text-xl font-bold">thebooth</h1><p className="break-all text-sm text-slate-500">난이제TJ가내가원하는노래를넣어주길기다리지않겠어왜냐면내길은내힘으로찾아가는거니까</p></div>
      </div>
      {view.showSongs && !folderGate && <nav className="shrink-0" aria-label="화면 선택"><IconAction label="환경 설정" icon="settings" onClick={showGeneral} /></nav>}
    </div></header>
    <main className="mx-auto min-h-[calc(var(--view-height)-8rem)] max-w-5xl px-8 py-10" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
      {view.showRuntime && <><h2 className="text-2xl font-bold">실행 환경 준비</h2><RuntimePanel state={runtime} /></>}
      {view.showEngine && <EngineStatus canRebuild={canRebuildRuntime(runtime, sidecar)} />}
      {settingsModal}
      {errorAlert}
      {api && songId && <div hidden={!editorVisible}><EditorContainer key={`${songId}:${editorNonce}`} api={api} id={songId} visible={editorVisible} firstMakes={firstMakes} registerLeaveGuard={registerLeaveGuard} registerProject={registerProject} onSaveProject={() => void saveProject(false)} onProjectStatus={changeProjectWindow} onBack={() => void leaveThen(goStart)} onPrepare={showEnvironment} /></div>}
      {view.showSongs && !api && <div className="mt-8"><Button size="small" variant="secondary" appearance="outlined" onClick={showEnvironment}>환경 설정</Button></div>}
    </main>
  </div>
}
