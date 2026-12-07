import { Button } from '@thewrong/ui'
import { useCallback, useRef, useState, useSyncExternalStore, type DragEvent as ReactDragEvent } from 'react'
import { SettingsModal } from '@/features/prepare/SettingsModal'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { createLeaveGuards, type LeaveDecision, type LeaveGuard, type LeaveReason, type RegisterLeaveGuard } from '@/features/editor/leaveGuards'
import { projectFileName, type ProjectHandle, type ProjectStatus, type RegisterProject } from '@/features/editor/projectSave'
import { AppIcon } from '@/components/AppIcon'
import { showNotice } from '@/components/notice'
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
import { cancelClose, chooseProjectToOpen, closeWindow, isBoothFileName, proceedClose, syncMigrating, syncProjectWindow } from '@/lib/projectFile'
import { RuntimePanel } from '@/features/prepare/RuntimePanel'
import { appView, canRebuildRuntime } from '@/features/prepare/appView'
import { IconAction } from '@/features/songs/IconAction'
import { ApiError, createApi, errorMessage, type Api } from '@/lib/api'
import { useSidecar, useSidecarSubscribe } from '@/lib/sidecarContext'
import { useRuntime } from '@/lib/runtimeContext'
import { NOT_BOOTH_FILE_MESSAGE } from '@shared/ipc'
import { bridge } from '@/lib/bridge'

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
    // 준비된 상태는 따로 알리지 않는다. 연결 확인이 실패했을 때만 알린다.
    const failure = health?.baseUrl === baseUrl ? health.error : undefined
    return failure ? <p className="text-sm text-rose-700" role="alert">{failure}</p> : null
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
          void bridge().restartSidecar().catch(() => setRestartError(true))
        }}>다시 시작</Button>
        {canRebuild && <Button size="small" variant="secondary" appearance="outlined" disabled={rebuildPending} onClick={() => {
          if (rebuildRequest.current) return
          rebuildRequest.current = true
          setRebuildPending(true)
          setRebuildError(false)
          void bridge().rebuildRuntime().catch(() => setRebuildError(true)).finally(() => {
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

type LeaveOutcome = 'left' | 'cancelled' | 'blocked'

const ENGINE_NOT_READY = '처리 엔진이 준비되면 프로젝트를 만들거나 열 수 있습니다.'
const MIGRATING = '이전 곡을 옮기는 중이라 지금은 할 수 없어요. 옮기기가 끝난 뒤 다시 시도해 주세요.'
/** 폴더 정하기 단계 동안 다른 길(환경 설정·만들기·열기·끌어다 놓기)로 건너뛰지 않게 막을 때의 안내. */
export const FOLDER_SETUP_FIRST = '먼저 저장 폴더를 정해 주세요. [이 위치로 시작]을 누른 뒤에 할 수 있어요.'
/** 폴더 정하기 단계라 열기·만들기 요청을 보관했을 때의 안내. */
export const FOLDER_SETUP_QUEUED = '먼저 저장 폴더를 정해 주세요. 폴더를 정하면 파일을 엽니다.'
/** 판정 중 끌어다 놓은 음원만 보관했을 때의 안내(열 파일이 아니라 새 프로젝트를 만들 음원이라 문구를 나눈다). */
export const FOLDER_SETUP_RESUME = '먼저 저장 폴더를 정해 주세요. 폴더를 정하면 놓은 음원으로 새 프로젝트를 만듭니다.'
/** 열 파일과 음원을 함께 보관했을 때의 안내. 파일을 열면 음원은 버린다(queuedSource 정책). */
export const FOLDER_SETUP_QUEUED_WITH_SOURCE = '먼저 저장 폴더를 정해 주세요. 폴더를 정하면 파일을 엽니다. 함께 놓은 음원은 쓰지 않으니 필요하면 다시 놓아 주세요.'
/** 보관한 음원을 버릴 때(보관한 파일을 열거나 다른 파일로 편집기가 열림) 알리는 문구. */
export function droppedSourceNotice(path: string): string {
  return `다른 파일을 열어서 끌어다 놓은 음원(${projectFileName(path)})은 쓰지 않았어요. 필요하면 다시 놓아 주세요.`
}
/** 실행 환경이 준비되지 않아 시작 화면이 안 보일 때(처리 엔진은 있음) 열기 요청을 보관했다는 안내. */
export const RUNTIME_PENDING_OPEN = '실행 환경이 준비되면 파일을 엽니다.'
/** 같은 상황에서 메뉴 새로 만들기를 눌렀을 때의 안내(보관하지 않는다). */
export const RUNTIME_PENDING_NEW = '실행 환경이 준비되면 다시 시도해 주세요.'
const LEAVE_FAILED = '닫기 확인 중 문제가 생겼어요. 다시 시도해 주세요.'
/** 막혀서 남겨 둔 메인 닫기 대기를, 막힘이 풀렸는지 확인해 비우는 간격(ms). 대기를 남겨 둔 동안에만 돈다. */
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
  return (reason) => console.error(`[project] ${label} 실패`, reason)
}

export default function App() {
  // 환경 설정 모달. 실행 환경이 준비 상태를 벗어나면(재구성 시작 등) 닫고 실행 환경 준비 화면을 보인다.
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [songId, setSongIdState] = useState<string | null>(null)
  const songIdRef = useRef<string | null>(null)
  const [firstMakes] = useState(() => new Set<string>())
  const [createPending, setCreatePending] = useState(false)
  const createRequest = useRef(false)
  const [leaving, setLeaving] = useState(false)
  const leaveRequest = useRef(false)
  const [leaveGuards] = useState(createLeaveGuards)
  // 열린 편집기의 .booth 저장 손잡이(곡을 불러오면 EditorContainer가 등록한다).
  const project = useRef<ProjectHandle | null>(null)
  const releasing = useRef<{ guards: LeaveGuard[]; project: ProjectHandle | null } | null>(null)
  const setSongId = useCallback((id: string | null) => {
    releasing.current = { guards: leaveGuards.registered(), project: project.current }
    songIdRef.current = id; setSongIdState(id)
  }, [leaveGuards])
  const saveChoice = useChoice<'save' | 'discard'>()
  // 이전 곡 안내에서 "나중에"를 골랐는지. 이번 실행 동안만 기억한다(다음 실행 때 다시 안내).
  const [legacyDeferred, setLegacyDeferred] = useState(false)
  /**
   * 이전 곡을 옮기는 중인지. 그동안 시작 화면을 떠나는 동작을 막는다.
   * - 렌더러가 막고 안내: 메뉴 새로 만들기·열기·닫기(Cmd/Ctrl+W), 끌어다 놓기, 헤더 톱니바퀴(환경 설정), 시작 화면 버튼(busy)
   * - 렌더러가 미룸: 열기 요청(Finder·메뉴 최근 항목)은 대기열에 넣고 끝난 뒤 연다
   * - 메인이 막음: 창 닫기·앱 종료(Cmd+Q)는 setMigrating으로 알린 closeGuard가 네이티브 확인 창으로 묻는다
   */
  const [migrating, setMigrating] = useState(false)
  const migratingRef = useRef(false)
  function changeMigrating(running: boolean): void {
    migratingRef.current = running; setMigrating(running)
    void syncMigrating(running).catch(logRejection('옮기기 상태 알리기'))
    if (!running) drainRef.current()
  }
  /**
   * 시작 화면이 알린 폴더 단계(FolderGate). 실제 판정은 gateOf가 한다 — 시작 화면이 보일 때만(처리 엔진 준비·편집기 없음) 이 값을 쓰고,
   * 처리 엔진은 있는데 시작 화면이 안 보이면(실행 환경 준비 전) 'loading'이다.
   * 알리기 전(처음 마운트·다시 돌아옴)은 'loading'으로 본다 — 부모·자식 effect 순서와 상관없이 판정 전에 보관된 열기가 풀리지 않게.
   * - 'loading': 열기 요청·열기 대화상자 결과·끌어다 놓은 파일은 보관했다가 판정이 끝나면 처리하고, 메뉴 새로 만들기는 하지 않는다.
   *   시작 화면에서 설정을 읽는 중(보통 아주 짧다)이면 안내 없이 기다리고, 실행 환경 준비 전(오래 걸릴 수 있다)이면 한 줄로 알린다
   *   (RUNTIME_PENDING_OPEN·RUNTIME_PENDING_NEW). 환경 설정·톱니바퀴는 막는다.
   * - 'setup'(FolderSetup 표시): 톱니바퀴를 숨기고 새로 만들기·열기·끌어다 놓기·환경 설정은 안내만 한다(환경 설정에서 폴더를
   *   바꿔도 FolderSetup의 제안값이 남아 [이 위치로 시작]이 덮어쓰는 일을 막는다). 열기 요청은 보관하고 폴더를 정한 뒤 연다.
   */
  const [reportedGate, setReportedGate] = useState<FolderGate>('loading')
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
  const sessionKey = baseUrl && token ? JSON.stringify([baseUrl, token]) : 'not-ready'
  // 열거나 만들 때마다 올려 EditorContainer를 항상 다시 마운트한다. 같은 곡 id를 다시 열어(use_file 등) 작업 공간이
  // 파일 내용으로 바뀌었어도 옛 화면 상태가 남아 저장·PATCH로 되돌린 내용을 덮어쓰지 않게 한다.
  const [editorNonce, setEditorNonce] = useState(0)
  // 열기 오류는 열기 훅이 새 요청을 시작할 때 지우고, 성공하면 남지 않는다. 새로 만들기는 create에서 지운다.
  /**
   * 판정 중 끌어다 놓은 음원. 판정이 끝나(폴더를 정한 뒤 포함) 시작 화면이 풀리면 그 음원으로 새 프로젝트를 만든다.
   * 정책: 편집기가 열리면(보관한 .booth 열기 포함, 어떤 경로로든) 버리고 한 줄로 알린다 — 나중에 시작 화면으로 돌아왔을 때
   * 예고 없이 만들어지지 않게. 보관한 음원으로 만들 때(nextSource)는 편집기를 열기 전에 비우므로 알리지 않는다.
   */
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
  /**
   * 폴더 단계를 보는 범위. 편집기가 열려 있거나 처리 엔진이 없으면 막지 않는다(처리 엔진이 없을 때는 기존 대기열 규칙이 보관한다).
   * 처리 엔진은 있는데 시작 화면이 안 보이면(실행 환경이 아직 ready가 아닌 틈 등) 'loading'으로 본다 — 열기·새로 만들기를
   * 숨은 편집기로 실행하지 않고, 열기는 보관했다가 시작 화면이 보여 StartScreen이 마운트되고 판정이 끝나면 처리한다.
   * 이때 StartScreen이 마운트되며 다시 읽으므로 'loading'에 계속 갇히지 않는다(시작 화면이 끝내 안 보이면 열 화면도 없다).
   */
  const folderGate = folderGateOf(api !== null, songId !== null, view.showSongs, reportedGate)
  const showSongsRef = useLatestRef(view.showSongs)
  /** 핸들러(오래된 클로저일 수 있음)에서 쓰는 지금의 폴더 단계. */
  const gateNow = (): FolderGate => folderGateOf(apiRef.current !== null, songIdRef.current !== null, showSongsRef.current, reportedGateRef.current)
  // 처리 엔진 준비 전이나 다른 요청 중에 들어온 열기 요청(Finder·시작 인자)은 순서대로 보관했다가 연다.
  const queuedOpensRef = useRef<string[]>([])
  // 판정 결과가 폴더 정하기면, 판정 중에 보관한 것이 있을 때 한 번 알린다(판정 중에는 조용히 보관만 했으므로).
  const changeFolderGate = (gate: FolderGate) => {
    const previous = gateNow()
    reportedGateRef.current = gate; setReportedGate(gate)
    if (previous === 'loading' && gateNow() === 'setup') {
      const queuedNotice = queuedOpensRef.current.length > 0 ? (queuedSourceRef.current !== null ? FOLDER_SETUP_QUEUED_WITH_SOURCE : FOLDER_SETUP_QUEUED) : queuedSourceRef.current !== null ? FOLDER_SETUP_RESUME : null
      if (queuedNotice) showNotice(queuedNotice)
    }
    drainRef.current()
  }
  const preventFileNavigation = (event: DragEvent) => event.preventDefault()
  useEventListener(window, 'dragover', preventFileNavigation)
  useEventListener(window, 'drop', preventFileNavigation)
  // 창 제목·macOS 문서 편집 표시·닫기 가로채기(dirty)를 맞춘다. 편집기가 없으면 null(dirty 아님·경로 없음).
  // 창 제목·•·대표 파일은 프로젝트 저장 상태(dirty)만 따르고, 닫기 가로채기는 편집기의 반영 안 된 편집(unsaved)도 본다.
  const editorUnsaved = useSyncExternalStore(leaveGuards.subscribe, leaveGuards.unsaved)
  const windowState = songId ? projectWindow : null
  const windowOpen = windowState !== null
  const windowPath = windowState?.path ?? null
  const windowTitle = windowState?.title ?? null
  const windowDirty = windowState?.dirty ?? false
  const windowUnsaved = windowOpen && editorUnsaved
  useApplyEffect(() => {
    void syncProjectWindow(windowOpen ? { path: windowPath, title: windowTitle, dirty: windowDirty, unsaved: windowUnsaved } : null).catch(logRejection('창 상태 맞추기'))
  }, [windowOpen, windowPath, windowTitle, windowDirty, windowUnsaved])
  const openPath = opener.open
  function openProject(path: string, target?: Api): Promise<void> { setMessage(null); return openPath(path, target).finally(() => drainRef.current()) }
  /**
   * 떠나기 확인의 마지막 단계: 프로젝트에 저장 안 된 변경이 있으면 "저장 / 저장 안 함 / 취소"를 묻는다.
   * 체인의 다른 확인(저장 안 한 타이밍·가사)이 모두 승인한 뒤에만 불리므로, 여기서 저장해도 뒤에서 취소되지 않는다.
   * 저장은 위치가 없으면 저장 대화상자를 띄우고, 대화상자 취소·저장 실패면 떠나지 않는다. 문구는 이동·닫기에 공통이다.
   *
   * "저장"은 메뉴 저장과 달리 타이밍·가사를 반영(체인 flush)하지 않는다. 이 단계에 왔다는 것은 앞의 확인에서
   * 저장 안 한 타이밍·가사를 "버리고 이동/닫기"로 승인했다는 뜻이므로, 그 편집을 반영하지 않고 작업 공간 그대로 저장한다.
   * 다만 진행 중인 입력란 쓰기(제목·가수·화면 설정)는 끝날 때까지 기다린 뒤 저장한다(prepare = 체인 settle).
   */
  async function confirmProjectLeave(): Promise<LeaveDecision> {
    const handle = project.current
    if (!handle) return true
    if (handle.saving()) return { blocked: '프로젝트를 저장하는 중이라 지금은 이동할 수 없어요. 저장이 끝난 뒤 다시 시도해 주세요.' }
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
    // 제약: 한 번도 저장하지 않은 새 프로젝트에서 "저장 안 함"을 고르면 작업 공간은 앱 데이터에 남지만 최근 목록에도
    // 이전 곡 목록(링크 없는 곡만)에도 나오지 않아 다시 열 수 없다. 정리·복구는 4단계(파일 연결·복구·정리)에서 한다.
    return choice === 'discard'
  }
  /**
   * 편집기를 떠나는 모든 경로(시작 화면 돌아가기, 메뉴 새로 만들기·열기·닫기, 창 닫기·앱 종료)의 공통 입구.
   * 열린 편집기가 있으면 떠나기 확인 체인(저장 안 한 타이밍·가사 → 프로젝트 저장)을 거치고, 승인되면 next를 실행한다.
   * 결과: 'left'(떠남), 'cancelled'(사용자가 확인 창에서 취소), 'blocked'(저장 중 등으로 막힘·다른 떠나기 확인이 이미 진행 중·확인 중 예외).
   * 창 닫기(close-request)는 'cancelled'면 바로 메인 대기를 비운다(cancelClose). 'blocked'면 holdClose로 대기를 남긴다
   * (holdClose 주석: 막힌 동안 다시 닫으면 네이티브 강제 닫기 확인, 막힘이 풀리면 대기를 비워 다시 렌더러 확인으로).
   */
  async function leaveThen(next: () => void | Promise<void>, reason: LeaveReason = 'navigate'): Promise<LeaveOutcome> {
    if (leaveRequest.current && songIdRef.current) return 'blocked'
    const outcome = await confirmLeave(next, reason)
    drainRef.current()
    return outcome
  }
  async function confirmLeave(next: () => void | Promise<void>, reason: LeaveReason): Promise<LeaveOutcome> {
    if (!songIdRef.current) { await next(); return 'left' }
    leaveRequest.current = true; setLeaving(true)
    // 환경 설정 모달이 떠 있으면 닫고 편집기를 보여야 확인 창이 보인다. 취소하면 모달을 다시 연다.
    const previousSettings = settingsOpen
    setSettingsOpen(false)
    let decision: LeaveDecision
    try { decision = await leaveGuards.confirm(confirmProjectLeave, reason) }
    catch (reason) { console.error('[project] 떠나기 확인 실패', reason); decision = { blocked: LEAVE_FAILED } }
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
  /**
   * 메뉴 저장·다른 이름으로 저장. 저장 직전 편집기의 반영 안 된 편집(입력란·타이밍)을 먼저 반영한다.
   * 떠나기 확인 중(저장 확인 창이 떠 있을 수 있음)에는 무시한다. 확인 창의 "저장"과 겹쳐 그쪽이 조용히 실패하지 않게.
   */
  /** 떠나기(닫기)를 막는 일이 진행 중인지. 떠나기 확인 진행 중·프로젝트 저장 중(저장 대화상자 포함)·각 화면의 막힘(busy). */
  function leaveBlocked(): boolean {
    return leaveRequest.current || (project.current?.saving() ?? false) || leaveGuards.busy()
  }
  const leaveBlockedRef = useLatestRef(leaveBlocked)
  const heldClose = useRef<number | null>(null)
  /**
   * 창 닫기가 막혀(blocked) 메인 대기(pending)를 남긴 상태를 관리한다.
   * - 막힌 동안 다시 닫으면 메인이 렌더러를 거치지 않고 네이티브 강제 닫기 확인을 띄운다. 막힘(사이드카 요청이 멈춤 등)이
   *   풀리지 않아도 앱을 끌 수 있게.
   * - 막힘이 풀리면(leaveBlocked가 false) cancelClose로 대기를 비운다. 다음 닫기는 다시 렌더러의 저장/저장 안 함/취소 확인.
   *   막힘 원인이 여러 화면의 ref에 흩어져 있어, 끝나는 지점마다 알리는 대신 대기를 남긴 동안에만 짧게 확인한다.
   *   막힘이 아닌 이유(입력란 저장 실패·예외 안내)로 막혔으면 첫 확인에서 바로 비운다.
   */
  function holdClose(): void {
    if (heldClose.current !== null) return
    const check = () => {
      if (leaveBlockedRef.current()) return
      if (heldClose.current !== null) { window.clearInterval(heldClose.current); heldClose.current = null }
      void cancelClose().catch(logRejection('닫기 대기 비우기'))
    }
    heldClose.current = window.setInterval(check, HELD_CLOSE_POLL_MS)
    check()
  }
  useUnmount(() => { if (heldClose.current !== null) window.clearInterval(heldClose.current) })
  async function saveProject(as: boolean): Promise<void> {
    if (leaveRequest.current) return
    await project.current?.save({ as, prepare: leaveGuards.flush })
  }
  const goStart = () => { setMessage(null); opener.clearError(); setSongId(null) }
  /** 열기 요청(Finder·메뉴 최근 항목). 처리 엔진이 없거나 다른 요청 중이면 대기열에 넣는다(옮기는 중이면 끝난 뒤 연다). */
  function requestOpen(path: string): void {
    const gate = gateNow()
    const target = apiRef.current
    if (!target || (busy && busyNow()) || gate) {
      if (migratingRef.current) showNotice('이전 곡을 옮기는 중이에요. 옮기기가 끝나면 파일을 엽니다.')
      else if (gate === 'setup') showNotice(FOLDER_SETUP_QUEUED)
      // 실행 환경 준비 전이면 오래 걸릴 수 있어 알린다(같은 파일을 다시 보관할 때는 다시 알리지 않는다).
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
      // 대기열 맨 앞 하나를 꺼내 연다. 여는 동안 busy가 되므로 나머지는 끝난 뒤 차례로 열린다.
      queuedOpensRef.current = rest
      // 함께 보관한 음원은 열기를 꺼내는 지금 버린다(안내 문구대로). 열기가 실패·취소돼도 그 음원으로 몰래 만들지 않고
      // 열기 실패 오류도 지우지 않게.
      const dropped = queuedSourceRef.current
      if (dropped) { queuedSourceRef.current = null; showNotice(droppedSourceNotice(dropped)) }
      void leaveThen(() => openProject(nextOpen, target))
      return
    }
    // 시작 화면에서만 만든다(편집기가 열려 있으면 떠나기 확인 없이 바꾸지 않도록 시작 화면으로 돌아올 때까지 둔다).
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
  /** 새 프로젝트. sourcePath가 있으면 그 음원을 넣어 만든다(끌어다 놓기). */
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
    // 판정 중에는 대화상자를 그대로 띄우고, 고른 파일은 requestOpen이 보관한다.
    if (gateNow() === 'setup') { showNotice(FOLDER_SETUP_FIRST); return }
    if (busy) return
    let path: string | null
    try { path = await chooseProjectToOpen() }
    catch (reason) { setMessage(openDialogFailure(reason)); return }
    // 파일을 고른 뒤에 떠나기를 묻는다(대화상자를 취소하면 편집기를 그대로 둔다).
    // 대화상자가 떠 있는 동안 다른 열기가 시작됐을 수 있어 최신 requestOpen(대기열 규칙)으로 넘긴다.
    if (path) requestOpenRef.current(path)
  }
  useProjectCommands((command) => {
    // 이전 곡을 옮기는 중에는 시작 화면을 떠나는 메뉴 명령을 막고 안내한다. 열기 요청(open-path)은 끝난 뒤 연다.
    if (migratingRef.current && (command.type === 'new' || command.type === 'close')) { showNotice(MIGRATING); return }
    if (command.type === 'new') {
      const gate = gateNow()
      if (gate === 'setup') { showNotice(FOLDER_SETUP_FIRST); return }
      // 'loading'이면 만들지 않는다(보관하지 않는다 — 잃을 입력이 없다). 시작 화면의 설정 읽기(보통 아주 짧다)면 조용히,
      // 실행 환경 준비 전이면 오래 걸릴 수 있어 한 줄로 알린다.
      if (gate === 'loading') { if (api && !view.showSongs) showNotice(RUNTIME_PENDING_NEW); return }
    }
    switch (command.type) {
      // 처리 엔진이 없으면 떠나기 확인 전에 안내하고 멈춘다(확인하고 나서 만들지 못하는 일이 없게).
      case 'new': if (!api) setMessage(ENGINE_NOT_READY); else if (!busy) void leaveThen(() => create()); break
      case 'open': void openDialog(); break
      case 'open-path': requestOpen(command.path); break
      // 열린 프로젝트가 있으면 (확인 후) 시작 화면으로, 없으면 창을 닫는다.
      case 'close': if (songId) void leaveThen(goStart); else void closeWindow().catch(logRejection('창 닫기')); break
      // 저장 안 된 변경이 있어 메인이 창 닫기·종료를 멈췄다. 떠나기 확인과 같은 질문을 거쳐 진행하거나 취소한다.
      // 편집기가 없으면 바로 진행한다. 저장 후 dirty:false가 먼저 메인에 닿아도 proceed하면 닫힌다(closeGuard 계약).
      // 사용자가 취소했으면 메인 대기를 바로 비운다. 막힘이면 막힘이 풀릴 때까지 남긴다(holdClose 주석).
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
      // 판정 중에 놓은 파일은 보관했다가 판정이 끝나면 처리한다.
      else if (gate === 'loading' && booth) requestOpen(path)
      else if (gate === 'loading') queuedSourceRef.current = path
      else if (booth) void openProject(path)
      else void create(path)
    } catch { setMessage('파일 경로를 확인할 수 없습니다.') }
  }
  /** 환경 설정 모달을 연다. 헤더 톱니바퀴·시작 화면 안내·만들기/내보내기의 "환경 설정" 링크가 같이 쓴다. */
  const showPrepare = () => {
    if (migratingRef.current) { showNotice(MIGRATING); return }
    const gate = gateNow()
    if (gate === 'setup') { showNotice(FOLDER_SETUP_FIRST); return }
    if (gate === 'loading') return
    setMessage(null); opener.clearError(); setSettingsOpen(true)
  }
  const error = message ?? opener.error
  // 환경 설정 모달이 떠 있는 동안 편집기(전체 화면)는 숨긴다 — 만들기·내보내기 모달 위에 겹치지 않고 닫으면 그대로 돌아온다.
  const editorVisible = view.showSongs && !settingsOpen
  return <div className="min-h-screen bg-white text-slate-900">
    {opener.dialogs}
    {saveChoice.dialog}
    <header><div className="mx-auto flex max-w-5xl items-start justify-between gap-8 px-8 pt-8">
      <div className="flex min-w-0 items-center gap-3">
        <AppIcon className="size-10 shrink-0" />
        <div className="min-w-0"><h1 className="text-xl font-bold">thebooth</h1><p className="break-all text-sm text-slate-500">난이제TJ가내가원하는노래를넣어주길기다리지않겠어왜냐면내길은내힘으로찾아가는거니까</p></div>
      </div>
      {view.showSongs && !folderGate && <nav className="shrink-0" aria-label="화면 선택"><IconAction label="환경 설정" icon="settings" onClick={showPrepare} /></nav>}
    </div></header>
    <main className="mx-auto min-h-[calc(100vh-8rem)] max-w-5xl px-8 py-10" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
      {view.showRuntime && <><h2 className="text-2xl font-bold">실행 환경 준비</h2><RuntimePanel state={runtime} /></>}
      {view.showEngine && <EngineStatus canRebuild={canRebuildRuntime(runtime, sidecar)} />}
      <SettingsModal key={sessionKey} open={settingsOpen && view.showSongs} onClose={() => setSettingsOpen(false)} runtime={runtime} sidecar={sidecar} projectOpen={songId !== null} />
      {error && <p className="mt-6 rounded-xl bg-amber-50 p-4 text-sm text-amber-900" role="alert">{error}</p>}
      {api && songId && <div hidden={!editorVisible}><EditorContainer key={`${songId}:${editorNonce}`} api={api} id={songId} visible={editorVisible} firstMakes={firstMakes} registerLeaveGuard={registerLeaveGuard} registerProject={registerProject} onProjectStatus={changeProjectWindow} onBack={() => void leaveThen(goStart)} onPrepare={showPrepare} /></div>}
      {view.showSongs && api && !songId && <StartScreen api={api} busy={busy} onNew={() => void create()} onOpenDialog={() => void openDialog()} onOpenPath={(path) => void openProject(path)} onPrepare={showPrepare} legacyDeferred={legacyDeferred} onDeferLegacy={() => setLegacyDeferred(true)} onOpenSong={(id) => { if (!busy) openEditor(id) }} onMigratingChange={changeMigrating} onFolderSetupChange={changeFolderGate} />}
      {view.showSongs && !api && <div className="mt-8 flex flex-wrap items-center gap-3 text-sm text-slate-500"><p>{ENGINE_NOT_READY}</p><Button size="small" variant="secondary" appearance="outlined" onClick={showPrepare}>환경 설정</Button></div>}
    </main>
  </div>
}
