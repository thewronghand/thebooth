import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ProjectCommand, WindowLayout } from '@shared/ipc'
import type { FolderSettingsState } from '@shared/writeAccess'
import { findElement, HookHarness, type Element } from './hookHarness'

const mocks = vi.hoisted(() => ({
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  models: [] as unknown[] | null,
  modelsError: null as string | null,
  sidecar: { status: 'starting' } as Record<string, unknown>,
  runtime: { status: 'ready', variant: 'development' } as Record<string, unknown>
}))
vi.mock('react', async (original) => { const harness = await import('./hookHarness'); return { ...await original<typeof import('react')>(), ...harness, useMemo: (factory: () => unknown, deps: unknown[]) => harness.useCallback(factory, deps)() } })
vi.mock('@/lib/sidecarContext', async () => (await import('./sidecarMock')).sidecarMock(() => mocks.sidecar))
vi.mock('@/lib/runtimeContext', () => ({ useRuntime: () => mocks.runtime }))
vi.mock('@/hooks/useJobs', () => ({ useJobs: () => ({}), useJobRestart: () => () => {} }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: mocks.models, error: mocks.modelsError, revision: 1, refresh: async () => true }) }))
const notice = vi.hoisted(() => vi.fn())
vi.mock('@/components/notice', () => ({ showNotice: notice }))
vi.mock('@/lib/api', async (original) => ({ ...await original<typeof import('@/lib/api')>(), createApi: () => mocks.api }))
import App from '@/App'
import { droppedSourceNotice, FOLDER_SETUP_QUEUED, FOLDER_SETUP_QUEUED_WITH_SOURCE, FOLDER_SETUP_RESUME, MODEL_SETUP_FIRST, MODEL_SETUP_QUEUED, RUNTIME_PENDING_NEW, RUNTIME_PENDING_OPEN } from '@/features/shell/notices'
import { Modal } from '@thewrong/ui'
import { ApiError } from '@/lib/api'
import { FOLDER_SETTINGS_TIMEOUT_MS, StartScreen } from '@/features/start/StartScreen'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { FolderSetup } from '@/features/start/FolderSettings'
import { ModelSetup } from '@/features/onboarding/ModelSetup'
import { onboardingQueue } from '@/features/onboarding/onboardingQueue'
import { modelOf } from './fixtures'
import { WindowFit } from '@/components/WindowFit'
import { IconAction } from '@/features/songs/IconAction'
import { SettingsModal } from '@/features/prepare/SettingsModal'

const unset: FolderSettingsState = { projectFolder: null, exportFolder: null, suggested: { projectFolder: '/docs/thebooth', exportFolder: '/docs/thebooth/내보내기' }, appExecutable: '/app/thebooth', logPath: '/logs/thebooth.log' }
const decided: FolderSettingsState = { ...unset, projectFolder: '/docs/thebooth', exportFolder: '/docs/thebooth/내보내기' }
let command: ((value: ProjectCommand) => void) | undefined
let answerFolders: (value: FolderSettingsState) => void = () => {}
const bridge = {
  onProjectCommand: vi.fn((callback: (value: ProjectCommand) => void) => { command = callback; return () => {} }),
  projectReady: vi.fn(async () => {}),
  setWindowLayout: vi.fn<(layout: WindowLayout) => Promise<void>>(async () => {}),
  addRecentProject: vi.fn(async () => {}),
  setProjectWindow: vi.fn(async () => {}),
  setMigrating: vi.fn(async () => {}),
  openProjectDialog: vi.fn(async (): Promise<string | null> => '/docs/고른.booth'),
  pathForFile: vi.fn((file: { name: string }) => `/drop/${file.name}`),
  getFolderSettings: vi.fn(() => new Promise<FolderSettingsState>((resolve) => { answerFolders = resolve }))
}
let app: HookHarness
let start: HookHarness | undefined
const startProps = () => findElement(app.tree, (item) => item.type === StartScreen)?.props as Parameters<typeof StartScreen>[0] | undefined
beforeEach(() => {
  notice.mockClear()
  mocks.models = []
  mocks.modelsError = null
  onboardingQueue.begin([])
  bridge.getFolderSettings.mockClear()
  mocks.sidecar = { status: 'starting' }
  mocks.runtime = { status: 'ready', variant: 'development' }
  mocks.api = {
    openProject: vi.fn(async () => ({ song: { id: 'opened' }, recovered: false, restored: false })),
    addSong: vi.fn(async () => ({ id: 'dropped' })),
    createProject: vi.fn(async () => ({ id: 'empty' })),
    recentProjects: vi.fn(async () => []), legacySongs: vi.fn(async () => [])
  }
  vi.stubGlobal('window', { thebooth: bridge, addEventListener: () => {}, removeEventListener: () => {}, setInterval: () => 0, clearInterval: () => {} })
  app = new HookHarness(() => App())
  start = undefined
})
afterEach(() => { app.unmount(); start?.unmount(); command = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await app.flush()
    if (startProps()) {
      start ??= new HookHarness(() => StartScreen(startProps()!))
      start.rerender(); await start.flush()
    } else if (start) {
      start.unmount(); start = undefined
    }
  }
}
async function coldStart(): Promise<void> {
  await settle()
  command!({ type: 'open-path', path: '/finder/first.booth' }); await settle()
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  app.rerender(); await settle()
}
const editorId = () => findElement(app.tree, (item) => item.type === EditorContainer)?.props.id
const onMainScreen = () => findElement(app.tree, (item) => item.props['data-main-screen'] === '') !== undefined
const gear = () => findElement(app.tree, (item) => item.type === IconAction && item.props.label === '환경 설정')

it('첫 실행: 작은 준비 창을 띄운 뒤 폴더가 미정이면 큰 시작 창을 거치지 않고 작은 폴더 창으로 간다', async () => {
  bridge.setWindowLayout.mockClear()
  mocks.sidecar = { status: 'failed', message: '시작하지 못했습니다.', stderrTail: [] }
  await settle()
  expect(findElement(app.tree, (item) => item.type === WindowFit)?.props.layout).toBe('setup')
  expect(onMainScreen()).toBe(false)
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  app.rerender(); await settle()
  expect(onMainScreen()).toBe(false)
  answerFolders(unset); await settle()
  expect(onMainScreen()).toBe(false)
  expect(findElement(start!.tree, (item) => item.type === WindowFit)?.props.layout).toBe('folders')
  ;(findElement(start!.tree, (item) => item.type === FolderSetup)!.props.onSaved as (state: FolderSettingsState) => void)(decided); await settle()
  expect(onMainScreen()).toBe(true)
  expect(bridge.setWindowLayout.mock.calls.map(([layout]) => layout)).toEqual(['setup', 'splash', 'folders', 'start'])
})

it('콜드 스타트: 폴더가 이미 정해져 있으면 안내 없이 연다', async () => {
  await coldStart()
  expect(mocks.api.openProject).not.toHaveBeenCalled()
  expect(gear()).toBeUndefined()
  answerFolders(decided); await settle()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/first.booth', {})
  expect(editorId()).toBe('opened')
  expect(onMainScreen()).toBe(true)
  expect(notice).not.toHaveBeenCalled()
})

it('콜드 스타트: 폴더가 미정이면 폴더 정하기를 먼저 보이고 한 번 알린 뒤, 정하면 연다', async () => {
  await coldStart()
  answerFolders(unset); await settle()
  const setup = findElement(start!.tree, (item) => item.type === FolderSetup) as Element | undefined
  expect(setup).toBeDefined()
  expect(mocks.api.openProject).not.toHaveBeenCalled()
  expect(notice.mock.calls).toEqual([[FOLDER_SETUP_QUEUED]])
  ;(setup!.props.onSaved as (state: FolderSettingsState) => void)(decided); await settle()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/first.booth', {})
  expect(notice).toHaveBeenCalledOnce()
})

it('설정을 읽는 중에 끌어다 놓은 파일·열기 대화상자 결과는 안내 없이 보관했다가 처리하고, 새로 만들기는 조용히 무시한다', async () => {
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle()
  const drop = (name: string) => (findElement(app.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name }] } })
  drop('새 노래.mp3'); command!({ type: 'open' }); command!({ type: 'new' }); await settle()
  expect(bridge.openProjectDialog).toHaveBeenCalledOnce()
  expect(mocks.api.openProject).not.toHaveBeenCalled()
  expect(mocks.api.addSong).not.toHaveBeenCalled()
  expect(notice).not.toHaveBeenCalled()
  answerFolders(decided); await settle()
  expect(mocks.api.createProject).not.toHaveBeenCalled()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/docs/고른.booth', {})
  expect(editorId()).toBe('opened')
  expect(mocks.api.addSong).not.toHaveBeenCalled()
  expect(notice.mock.calls).toEqual([[droppedSourceNotice('/drop/새 노래.mp3')]])
})

it('설정을 읽는 중에 끌어다 놓은 음원은 판정이 끝나면 그 음원으로 만든다', async () => {
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle()
  ;(findElement(app.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name: '새 노래.mp3' }] } }); await settle()
  expect(mocks.api.addSong).not.toHaveBeenCalled()
  answerFolders(decided); await settle()
  expect(mocks.api.addSong).toHaveBeenCalledWith('/drop/새 노래.mp3', '새 노래')
  expect(editorId()).toBe('dropped')
  expect(notice).not.toHaveBeenCalled()
})

it('폴더 설정을 읽지 못하면(null) 막지 않는다', async () => {
  bridge.getFolderSettings.mockImplementationOnce(async () => { throw new Error('IPC 실패') })
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  await coldStart()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/first.booth', {})
  expect(notice).not.toHaveBeenCalled()
  error.mockRestore()
})

it('폴더 설정 읽기가 시간 제한을 넘기면 읽지 못한 것처럼 막힘을 푼다', async () => {
  vi.useFakeTimers()
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  await coldStart()
  expect(mocks.api.openProject).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(FOLDER_SETTINGS_TIMEOUT_MS - 1); await settle()
  expect(mocks.api.openProject).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1); await settle()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/first.booth', {})
  expect(notice).not.toHaveBeenCalled()
  error.mockRestore()
})

it('설정을 읽는 중에 끌어다 놓은 .booth는 열기로 보관하고, 환경 설정 열기는 조용히 무시한다', async () => {
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle()
  ;(startProps()!.onPrepare as () => void)(); await settle()
  expect(findElement(app.tree, (item) => item.type === SettingsModal)?.props.open).toBe(false)
  ;(findElement(app.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name: '곡.booth' }] } }); await settle()
  expect(mocks.api.openProject).not.toHaveBeenCalled()
  answerFolders(decided); await settle()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/drop/곡.booth', {})
  expect(mocks.api.addSong).not.toHaveBeenCalled()
  expect(notice).not.toHaveBeenCalled()
})

it('시작 화면이 사라질 때는 판정 전(loading)으로 알린다 — 다시 돌아오면 설정을 다시 읽으므로', async () => {
  const onFolderSetupChange = vi.fn()
  const alone = new HookHarness(() => StartScreen({ ...startPropsFor(), onFolderSetupChange }))
  await alone.flush()
  answerFolders(decided); await alone.flush(); await alone.flush()
  expect(onFolderSetupChange).toHaveBeenLastCalledWith(false)
  alone.unmount()
  expect(onFolderSetupChange).toHaveBeenLastCalledWith('loading')
})

function startPropsFor(): Parameters<typeof StartScreen>[0] {
  return { api: mocks.api as never, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onSettings: () => {}, onPrepare: () => {}, legacyDeferred: false, onDeferLegacy: () => {}, onOpenSong: () => {}, onMigratingChange: () => {} }
}

it('판정 중 보관한 .booth로 편집기가 열리면 보관한 음원은 한 줄로 알리고 버린다 — 나중에 시작 화면으로 돌아와도 만들어지지 않는다', async () => {
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle()
  ;(findElement(app.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name: '새 노래.mp3' }] } })
  command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
  answerFolders(decided); await settle()
  expect(editorId()).toBe('opened')
  expect(notice.mock.calls).toEqual([[droppedSourceNotice('/drop/새 노래.mp3')]])
  expect(droppedSourceNotice('/drop/새 노래.mp3')).toContain('새 노래.mp3')
  command!({ type: 'close' }); await settle()
  expect(editorId()).toBeUndefined()
  expect(startProps()).toBeDefined()
  answerFolders(decided); await settle()
  expect(mocks.api.addSong).not.toHaveBeenCalled()
  expect(notice).toHaveBeenCalledOnce()
})

it('판정 결과가 폴더 정하기이고 열기와 음원을 함께 보관했으면 둘 다 반영한 안내를 한 번 보이고, 정하면 파일을 열며 음원을 버린 것을 알린다', async () => {
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle()
  ;(findElement(app.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name: '새 노래.mp3' }] } })
  command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
  answerFolders(unset); await settle()
  expect(notice.mock.calls).toEqual([[FOLDER_SETUP_QUEUED_WITH_SOURCE]])
  expect(FOLDER_SETUP_QUEUED_WITH_SOURCE).not.toBe(FOLDER_SETUP_QUEUED)
  const setup = findElement(start!.tree, (item) => item.type === FolderSetup) as Element | undefined
  ;(setup!.props.onSaved as (state: FolderSettingsState) => void)(decided); await settle()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/a.booth', {})
  expect(mocks.api.addSong).not.toHaveBeenCalled()
  expect(notice.mock.calls).toEqual([[FOLDER_SETUP_QUEUED_WITH_SOURCE], [droppedSourceNotice('/drop/새 노래.mp3')]])
})

it('판정 결과가 폴더 정하기이고 음원만 보관했으면 "놓은 음원으로 새 프로젝트를 만든다" 안내를 한 번 보이고, 정하면 만든다(버림 안내 없음)', async () => {
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle()
  ;(findElement(app.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name: '새 노래.mp3' }] } }); await settle()
  answerFolders(unset); await settle()
  expect(notice.mock.calls).toEqual([[FOLDER_SETUP_RESUME]])
  const setup = findElement(start!.tree, (item) => item.type === FolderSetup) as Element | undefined
  ;(setup!.props.onSaved as (state: FolderSettingsState) => void)(decided); await settle()
  expect(mocks.api.addSong).toHaveBeenCalledWith('/drop/새 노래.mp3', '새 노래')
  expect(FOLDER_SETUP_RESUME).toContain('놓은 음원으로 새 프로젝트를 만듭니다')
  expect(notice).toHaveBeenCalledOnce()
})

it('처리 엔진은 있지만 시작 화면이 안 보이면(실행 환경 준비 전) 열기는 보관하고 새로 만들기는 실행하지 않으며, 시작 화면이 보이고 판정이 끝나면 연다', async () => {
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  mocks.runtime = { status: 'checking', startedAt: 1 }
  await settle()
  expect(startProps()).toBeUndefined()
  command!({ type: 'open-path', path: '/finder/a.booth' }); command!({ type: 'new' }); await settle()
  command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
  expect(mocks.api.openProject).not.toHaveBeenCalled()
  expect(mocks.api.createProject).not.toHaveBeenCalled()
  expect(editorId()).toBeUndefined()
  expect(notice.mock.calls).toEqual([[RUNTIME_PENDING_OPEN], [RUNTIME_PENDING_NEW]])
  mocks.runtime = { status: 'ready', variant: 'development' }
  app.rerender(); await settle()
  expect(startProps()).toBeDefined()
  expect(mocks.api.openProject).not.toHaveBeenCalled()
  answerFolders(decided); await settle()
  expect(mocks.api.openProject).toHaveBeenCalledOnce()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/a.booth', {})
  expect(mocks.api.createProject).not.toHaveBeenCalled()
  expect(notice).toHaveBeenCalledTimes(2)
})

it('시작 화면이 보이고 설정을 읽는 중의 새로 만들기는 안내 없이 무시한다(실행 환경 안내는 시작 화면이 안 보일 때만)', async () => {
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle()
  command!({ type: 'new' }); command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
  expect(mocks.api.createProject).not.toHaveBeenCalled()
  expect(notice).not.toHaveBeenCalled()
})

async function queueOpenWithSource(): Promise<void> {
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle()
  ;(findElement(app.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name: '새 노래.mp3' }] } })
  command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
}
const alertText = () => findElement(app.tree, (item) => item.type === 'p' && item.props.role === 'alert')?.props.children

it('보관한 열기가 실패하면 열기 오류가 남고, 함께 보관한 음원으로 만들지 않으며 버린 것을 알린다', async () => {
  await queueOpenWithSource()
  mocks.api.openProject.mockRejectedValueOnce(new Error('프로젝트 파일이 깨졌습니다.'))
  answerFolders(decided); await settle(); await settle()
  expect(mocks.api.openProject).toHaveBeenCalledOnce()
  expect(editorId()).toBeUndefined()
  expect(alertText()).toBe('프로젝트를 열지 못했습니다.')
  expect(mocks.api.addSong).not.toHaveBeenCalled()
  expect(mocks.api.createProject).not.toHaveBeenCalled()
  expect(notice.mock.calls).toEqual([[droppedSourceNotice('/drop/새 노래.mp3')]])
})

it('보관한 열기에서 저장 안 한 작업 충돌 확인을 취소하면 새 프로젝트가 생기지 않는다', async () => {
  await queueOpenWithSource()
  mocks.api.openProject.mockRejectedValueOnce(new ApiError(409, '저장하지 않은 변경', [], { error: '저장하지 않은 변경', code: 'workspace_dirty', song_id: 'old', other_source: false }))
  answerFolders(decided); await settle()
  const dialog = findElement(app.tree, (item) => item.type === Modal && item.props.open === true)
  expect(dialog?.props.title).toBe('저장하지 않은 작업이 있어요')
  ;(dialog!.props.onClose as () => void)(); await settle(); await settle()
  expect(mocks.api.openProject).toHaveBeenCalledOnce()
  expect(editorId()).toBeUndefined()
  expect(mocks.api.addSong).not.toHaveBeenCalled()
  expect(mocks.api.createProject).not.toHaveBeenCalled()
  expect(notice.mock.calls).toEqual([[droppedSourceNotice('/drop/새 노래.mp3')]])
})

it('폴더를 처음 정한 뒤 없는 모델이 있으면 작은 창에 모델 받기를 보이고, 기다리던 파일은 [시작하기]를 누른 뒤 연다', async () => {
  mocks.models = [modelOf({ installed: false })]
  bridge.setWindowLayout.mockClear()
  await coldStart()
  answerFolders(unset); await settle()
  ;(findElement(start!.tree, (item) => item.type === FolderSetup)!.props.onSaved as (state: FolderSettingsState) => void)(decided); await settle()
  const setup = findElement(start!.tree, (item) => item.type === ModelSetup)
  expect(setup).toBeDefined()
  expect(onMainScreen()).toBe(false)
  expect(bridge.setWindowLayout.mock.calls.at(-1)).toEqual(['folders'])
  expect(mocks.api.openProject).not.toHaveBeenCalled()
  expect(notice).toHaveBeenLastCalledWith(MODEL_SETUP_QUEUED)
  command!({ type: 'new' }); await settle()
  expect(notice).toHaveBeenLastCalledWith(MODEL_SETUP_FIRST)
  expect(mocks.api.createProject).not.toHaveBeenCalled()
  ;(setup!.props.onStart as () => void)(); await settle()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/first.booth', {})
  expect(onMainScreen()).toBe(true)
})

it('폴더가 이미 정해져 있으면 모델이 없어도 모델 받기를 보이지 않는다', async () => {
  mocks.models = [modelOf({ installed: false })]
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle(); answerFolders(decided); await settle()
  expect(findElement(start!.tree, (item) => item.type === ModelSetup)).toBeUndefined()
  expect(bridge.setWindowLayout.mock.calls.at(-1)).toEqual(['start'])
})

it('폴더를 처음 정했어도 모델이 모두 있으면 바로 시작 화면으로 간다', async () => {
  mocks.models = [modelOf()]
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle(); answerFolders(unset); await settle()
  ;(findElement(start!.tree, (item) => item.type === FolderSetup)!.props.onSaved as (state: FolderSettingsState) => void)(decided); await settle()
  expect(findElement(start!.tree, (item) => item.type === ModelSetup)).toBeUndefined()
  expect(onMainScreen()).toBe(true)
})

const shownSetup = () => findElement(start!.tree, (item) => item.type === FolderSetup)
async function saveFoldersBeforeModels(): Promise<{ done: () => boolean }> {
  mocks.models = null
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle(); answerFolders(unset); await settle()
  let done = false
  void Promise.resolve((shownSetup()!.props.onSaved as (state: FolderSettingsState) => Promise<void>)(decided)).then(() => { done = true })
  await settle()
  expect(done).toBe(false)
  expect(shownSetup()).toBeDefined()
  return { done: () => done }
}

it.each([['모두 있으면 시작 화면으로', true], ['없는 것이 있으면 모델 받기로', false]] as const)('모델 목록을 읽기 전에 폴더를 정하면 폴더 화면에서 기다렸다가 %s 간다', async (_, installed) => {
  const saving = await saveFoldersBeforeModels()
  mocks.models = [modelOf({ installed })]; await settle()
  expect(saving.done()).toBe(true)
  expect(shownSetup()).toBeUndefined()
  expect(findElement(start!.tree, (item) => item.type === ModelSetup) !== undefined).toBe(!installed)
  if (!installed) { (findElement(start!.tree, (item) => item.type === ModelSetup)!.props.onStart as () => void)(); await settle() }
  expect(onMainScreen()).toBe(true)
})

const shownModels = () => findElement(start!.tree, (item) => item.type === ModelSetup)
it('기다리던 모델 목록 읽기가 실패하면 받아야 할 목록을 남기고 모델 받기로 간다', async () => {
  const saving = await saveFoldersBeforeModels()
  mocks.modelsError = '모델 목록을 불러올 수 없습니다.'; await settle()
  expect(saving.done()).toBe(true)
  expect(shownModels()).toBeDefined()
  expect(onboardingQueue.getState().pending).toEqual(['ffmpeg', 'htdemucs', 'whisper-large-v3'])
})

it.each([['없는 것이 있으면 모델 받기를 보인다', false], ['모두 있으면 바로 시작 화면으로 간다', true]] as const)('폴더를 저장하고 모델 목록을 기다리다 엔진이 다시 켜져도 이어서 %s', async (_, installed) => {
  mocks.models = null
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle(); answerFolders(unset); await settle()
  ;(shownSetup()!.props.onSaving as () => () => void)()
  void (shownSetup()!.props.onSaved as (state: FolderSettingsState) => Promise<void>)(decided); await settle()
  mocks.sidecar = { status: 'starting' }; app.rerender(); await settle()
  expect(startProps()).toBeUndefined()
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost:2', token: 'token' }; app.rerender(); await settle()
  answerFolders(decided); await settle()
  expect(onMainScreen()).toBe(false)
  mocks.models = [modelOf({ installed })]; await settle()
  expect(shownModels() !== undefined).toBe(!installed)
  expect(onMainScreen()).toBe(installed)
  expect(onboardingQueue.getState()).toMatchObject({ pending: installed ? [] : ['htdemucs'], reserved: false })
})

it('폴더를 저장하다 엔진이 다시 켜지고 폴더 설정도 읽지 못하면, 막아 둔 받기를 풀고 모두 받을 목록에 둔다', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  bridge.getFolderSettings.mockImplementationOnce(async () => { throw new Error('IPC 실패') })
  onboardingQueue.reserve()
  await coldStart()
  expect(onboardingQueue.getState()).toMatchObject({ pending: ['ffmpeg', 'htdemucs', 'whisper-large-v3'], reserved: false })
  error.mockRestore()
})
