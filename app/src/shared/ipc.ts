import type { FolderCheck, FolderSettings, FolderSettingsState, PrepareFolderResult } from './writeAccess'

export type { FolderCheck, FolderSettings, FolderSettingsState, PrepareFolderResult } from './writeAccess'

export type SidecarState =
  | { status: 'starting' }
  | { status: 'ready'; baseUrl: string; token: string }
  | { status: 'failed'; message: string; stderrTail: string[] }
  | { status: 'exited'; code: number | null; signal: string | null; stderrTail: string[] }

export type RuntimeVariant = 'default' | 'cpu' | 'cu132'

/**
 * 환경 설정에서 고를 수 있는 실행 환경. 지금 구성 로직(syncArgs)이 지원하는 것만.
 * Windows는 NVIDIA GPU(CUDA 13.2)·CPU, 그 밖(macOS Apple Silicon)은 기본 하나뿐이다.
 */
export function runtimeVariantChoices(platform: string): RuntimeVariant[] {
  return platform === 'win32' ? ['cu132', 'cpu'] : ['default']
}
export type RuntimeSyncReason = 'initial' | 'update' | 'rebuild'
/**
 * 메인이 실행 환경 재구성을 거부한 이유(오류 문구를 문자열로 비교하지 않도록 구조화).
 * busy: 처리 엔진에 대기·진행 중인 작업이 있음. jobs-unknown: 작업을 확인하지 못함. in-progress: 이미 재구성 요청을 처리하는 중.
 */
export type RuntimeReconfigureRefusal = 'busy' | 'jobs-unknown' | 'in-progress'
/**
 * 재구성 요청 결과. ok: true는 "거부하지 않았다"는 뜻이다 — 보통은 재구성을 마쳤다는 뜻이지만,
 * 앱이 종료 중이면 아무것도 하지 않고 ok: true로 돌아온다(창이 닫히는 중이라 렌더러가 보일 안내가 없다).
 */
export type RuntimeReconfigureResult = { ok: true } | { ok: false; reason: RuntimeReconfigureRefusal }

export type RuntimeState =
  | { status: 'checking'; startedAt: number }
  | { status: 'syncing'; startedAt: number; stage: 'resetting' | 'copying' | 'installing'; variant: RuntimeVariant; reason: RuntimeSyncReason; logs: string[]; stalled?: boolean }
  | { status: 'ready'; variant: RuntimeVariant | 'development' }
  | { status: 'failed'; message: string; logs: string[]; variant?: RuntimeVariant }
  | { status: 'cancelled'; variant?: RuntimeVariant }

/** project:open-dialog가 .booth가 아닌 파일을 거부할 때의 오류 문구. 렌더러는 이 문구로 거부를 알아본다. */
export const NOT_BOOTH_FILE_MESSAGE = '.booth 파일만 열 수 있습니다.'

export interface FileFilter {
  name: string
  extensions: string[]
}

export interface OpenFileOptions {
  title: string
  filters: FileFilter[]
}

/**
 * 파일 메뉴(단축키 포함)에서 렌더러로 보내는 명령.
 * 'close'(Cmd/Ctrl+W)는 창 닫기가 아니라 프로젝트 닫기다. 열린 프로젝트가 없을 때 창을 닫을지는 렌더러가 정한다.
 */
export type ProjectMenuCommand = 'new' | 'open' | 'save' | 'save-as' | 'close'
/** 'close'는 창 닫기, 'quit'은 앱 종료(Cmd+Q 등). */
export type CloseReason = 'close' | 'quit'
export type ProjectCommand =
  | { type: ProjectMenuCommand }
  /**
   * 저장 안 된 변경이 있어 닫기·종료를 멈췄다. 확인 후 저장(또는 저장 안 함)이면 proceedClose(), 취소면 cancelClose()를 부른다.
   * 저장 완료로 dirty:false를 먼저 알려도 proceedClose()하면 닫힌다. 답을 기다리는 중에 닫기·종료가 다시 들어오면
   * 렌더러에 다시 보내지 않고 메인이 네이티브 확인 창을 띄운다(렌더러가 멈춰도 닫을 수 있게). 닫기 대기 중 종료가 오면 종료로 올린다.
   */
  | { type: 'close-request'; reason: CloseReason }
  /** 시작 인자·Finder 등에서 .booth 파일 열기를 요청했다. */
  | { type: 'open-path'; path: string }

/** 렌더러가 메인에 알리는 열린 프로젝트 상태. 열린 프로젝트가 없으면 null을 보낸다. */
export interface ProjectWindowState {
  /** 저장된 .booth 절대 경로. 아직 저장한 적 없으면 null. */
  path: string | null
  /** 경로가 없을 때 창 제목에 쓸 이름(없으면 "제목 없음"). */
  title: string | null
  /** 프로젝트 파일 기준 저장 안 된 변경. 창 제목 •·macOS 문서 편집 표시에 쓴다. */
  dirty: boolean
  /**
   * 편집기 안에 아직 서버에 반영하지 않은 편집(타이밍·가사)이 있는지. 창 표시는 바꾸지 않고
   * 창 닫기·종료 가로채기에만 쓴다(dirty || unsaved면 가로챈다). 없으면 false.
   */
  unsaved?: boolean
}

export interface SaveProjectOptions {
  /** 확장자 없는 기본 이름. 예: "<제목> - <가수>". 금지 문자는 메인이 바꾼다. */
  defaultName: string
}

export interface TheboothApi {
  platform: 'darwin' | 'win32' | 'other'
  getRuntime(): Promise<RuntimeState>
  onRuntime(callback: (state: RuntimeState) => void): () => void
  /**
   * 실패·취소된 실행 환경 구성을 다시 시도한다. variant를 주면 그 실행 환경으로 기록하고 구성한다(Windows: cu132·cpu).
   * 주지 않으면 지난 선택(기록이 없으면 nvidia-smi 자동 판정)을 쓴다. 한 번 기록한 선택은 자동 판정으로 되돌릴 수 없다.
   */
  retryRuntime(variant?: RuntimeVariant): Promise<void>
  cancelRuntime(): Promise<void>
  rebuildRuntime(): Promise<void>
  /**
   * 고른 실행 환경으로 다시 구성한다(처리 엔진을 멈추고 기존 Python·패키지를 지운 뒤 첫 실행 구성과 같은 과정).
   * 실행 환경이 준비된 상태에서만 할 수 있다. 끝나면 처리 엔진을 다시 시작한다.
   */
  reconfigureRuntime(variant: RuntimeVariant): Promise<RuntimeReconfigureResult>
  getSidecar(): Promise<SidecarState>
  onSidecar(callback: (state: SidecarState) => void): () => void
  restartSidecar(): Promise<void>
  openFile(options: OpenFileOptions): Promise<string | null>
  openFolder(): Promise<string | null>
  getSongBackground(id: string): Promise<string | null>
  trashSong(id: string): Promise<void>
  showInFolder(path: string): Promise<void>
  showAlignmentLog(path: string): Promise<void>
  /** https 주소를 기본 브라우저로 연다. 그 밖의 주소는 메인이 거부한다. */
  openExternal(url: string): Promise<void>
  pathForFile(file: File): string
  /** .booth 열기 대화상자. 취소면 null. */
  openProjectDialog(): Promise<string | null>
  /**
   * .booth 저장 대화상자. 기본 폴더는 설정한 프로젝트 폴더(없거나 사라졌으면 문서/thebooth, 그것도 없으면 문서).
   * 확장자를 보장한 경로, 취소면 null. 고른 폴더의 쓰기 확인은 호출부가 한다(probeFolder + 사이드카 /fs/probe).
   */
  saveProjectDialog(options: SaveProjectOptions): Promise<string | null>
  /** 이전 곡 옮기기의 기본 저장 폴더(설정한 프로젝트 폴더, 없으면 문서/thebooth). 아직 없을 수 있다. */
  defaultProjectFolder(): Promise<string>
  /** 앱 설정의 프로젝트·내보내기 폴더와 제안값·허용할 앱 실행 파일·기록 파일 위치. */
  getFolderSettings(): Promise<FolderSettingsState>
  /** 폴더 설정을 바꾼다(있는 폴더만). 쓰기 확인은 호출부가 먼저 한다. 바뀐 상태를 돌려준다. */
  setFolderSettings(patch: Partial<FolderSettings>): Promise<FolderSettingsState>
  /**
   * 메인 프로세스로 폴더에 시험 파일을 쓰고 지운다. create는 제안한 기본 폴더일 때만 없으면 만든다.
   * 실패는 기록 파일에 남기고 분류한 문구를 돌려준다.
   */
  probeFolder(path: string, options?: { create?: boolean }): Promise<FolderCheck>
  /**
   * 옮기기 직전 저장 폴더를 확인한다. 기본 폴더(문서/thebooth)면 없을 때 만들고, 그 밖의 폴더는 있어야 한다.
   * 성공이면 { ok: true, path }, 폴더 없음·만들기 실패(쓰기 차단 포함)는 { ok: false, kind, message }.
   * 절대 경로가 아닌 값만 예외로 거부한다.
   */
  prepareProjectFolder(path: string): Promise<PrepareFolderResult>
  /**
   * 이전 곡을 옮기는 중인지 알린다. true인 동안 메인은 창 닫기·앱 종료를 가로채 네이티브 확인을 띄운다.
   * 창 제목·문서 편집 표시는 바꾸지 않는다.
   */
  setMigrating(running: boolean): Promise<void>
  /** 창 제목·저장 안 됨 표시를 갱신하고 닫기 가로채기의 dirty 상태를 맞춘다. */
  setProjectWindow(state: ProjectWindowState | null): Promise<void>
  /** Dock·점프 목록 최근 항목에 등록한다. 앱 안 최근 목록(recent.json)은 사이드카가 정본이다. */
  addRecentProject(path: string): Promise<void>
  /** 창을 닫는다. 창 닫기와 같은 가드('close')를 거친다. 열린 프로젝트가 없을 때 Cmd/Ctrl+W에 쓴다. */
  closeWindow(): Promise<void>
  /** close-request를 받은 뒤 닫기(또는 종료)를 진행한다. */
  proceedClose(): Promise<void>
  /** close-request를 받은 뒤 사용자가 취소했다. 기다리던 요청을 비운다. */
  cancelClose(): Promise<void>
  onProjectCommand(callback: (command: ProjectCommand) => void): () => void
  /** 명령 구독 준비가 끝났음을 알린다. 그 전에 온 열기 요청이 이때 전달된다. */
  projectReady(): Promise<void>
}
