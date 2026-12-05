import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ProjectCommand } from '@shared/ipc'
import type { FolderSettingsState } from '@shared/writeAccess'
import { findElement, HookHarness, type Element } from './hookHarness'

// App과 실제 StartScreen을 각각 하네스로 그리고, StartScreen에는 App이 내려 준 props(onFolderSetupChange 등)를 그대로 넘긴다.
const mocks = vi.hoisted(() => ({
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  sidecar: { status: 'starting' } as Record<string, unknown>,
  runtime: { status: 'ready', variant: 'development' } as Record<string, unknown>
}))
vi.mock('react', async (original) => { const harness = await import('./hookHarness'); return { ...await original<typeof import('react')>(), ...harness, useMemo: (factory: () => unknown, deps: unknown[]) => harness.useCallback(factory, deps)() } })
vi.mock('@/lib/sidecarContext', () => ({ useSidecar: () => mocks.sidecar }))
vi.mock('@/lib/runtimeContext', () => ({ useRuntime: () => mocks.runtime }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: [], error: null, revision: 1, refresh: async () => true }) }))
const notice = vi.hoisted(() => vi.fn())
vi.mock('@/components/notice', () => ({ showNotice: notice }))
vi.mock('@/lib/api', async (original) => ({ ...await original<typeof import('@/lib/api')>(), createApi: () => mocks.api }))
import App, { FOLDER_SETUP_QUEUED, FOLDER_SETUP_RESUME } from '@/App'
import { FOLDER_SETTINGS_TIMEOUT_MS, StartScreen } from '@/features/start/StartScreen'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { FolderSetup } from '@/features/start/FolderSettings'
import { IconAction } from '@/features/songs/IconAction'
import { SettingsModal } from '@/features/prepare/SettingsModal'

const unset: FolderSettingsState = { projectFolder: null, exportFolder: null, suggested: { projectFolder: '/docs/thebooth', exportFolder: '/docs/thebooth/내보내기' } }
const decided: FolderSettingsState = { ...unset, projectFolder: '/docs/thebooth', exportFolder: '/docs/thebooth/내보내기' }
let command: ((value: ProjectCommand) => void) | undefined
let answerFolders: (value: FolderSettingsState) => void = () => {}
const bridge = {
  onProjectCommand: vi.fn((callback: (value: ProjectCommand) => void) => { command = callback; return () => {} }),
  projectReady: vi.fn(async () => {}),
  addRecentProject: vi.fn(async () => {}),
  setProjectWindow: vi.fn(async () => {}),
  setMigrating: vi.fn(async () => {}),
  openProjectDialog: vi.fn(async (): Promise<string | null> => '/docs/고른.booth'),
  pathForFile: vi.fn((file: { name: string }) => `/drop/${file.name}`),
  getFolderSettings: vi.fn(() => new Promise<FolderSettingsState>((resolve) => { answerFolders = resolve }))
}
let app: HookHarness
let start: HookHarness
const startProps = () => findElement(app.tree, (item) => item.type === StartScreen)?.props as Parameters<typeof StartScreen>[0] | undefined
beforeEach(() => {
  notice.mockClear()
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
  start = new HookHarness(() => StartScreen(startProps()!))
})
afterEach(() => { app.unmount(); start.unmount(); command = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

// 하네스는 부모 effect를 자식보다 먼저 돌린다(실제 React와 반대). App은 시작 화면의 첫 알림 전을 'loading'으로 보므로 순서와 상관없다.
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) { await app.flush(); if (startProps()) { start.rerender(); await start.flush() } }
}
async function coldStart(): Promise<void> {
  await settle()
  // 앱이 꺼진 상태에서 .booth를 더블클릭: 처리 엔진이 뜨기 전에 열기 요청이 온다
  command!({ type: 'open-path', path: '/finder/first.booth' }); await settle()
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  app.rerender(); await settle()
}
const editorId = () => findElement(app.tree, (item) => item.type === EditorContainer)?.props.id
const gear = () => findElement(app.tree, (item) => item.type === IconAction && item.props.label === '환경 설정')

it('콜드 스타트: 폴더가 이미 정해져 있으면 안내 없이 연다', async () => {
  await coldStart()
  // 설정을 읽는 중: 아직 열지 않고 안내도 없다
  expect(mocks.api.openProject).not.toHaveBeenCalled()
  expect(gear()).toBeUndefined()
  answerFolders(decided); await settle()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/first.booth', {})
  expect(editorId()).toBe('opened')
  expect(notice).not.toHaveBeenCalled()
})

it('콜드 스타트: 폴더가 미정이면 폴더 정하기를 먼저 보이고 한 번 알린 뒤, 정하면 연다', async () => {
  await coldStart()
  answerFolders(unset); await settle()
  const setup = findElement(start.tree, (item) => item.type === FolderSetup) as Element | undefined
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
  // 보관한 열기가 먼저 열린다. 끌어다 놓은 음원은 시작 화면으로 돌아왔을 때 만든다
  expect(mocks.api.openProject).toHaveBeenCalledWith('/docs/고른.booth', {})
  expect(editorId()).toBe('opened')
  // 편집기가 열려 있는 동안에는 보관한 음원으로 바꾸지 않는다
  expect(mocks.api.addSong).not.toHaveBeenCalled()
  expect(notice).not.toHaveBeenCalled()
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
  return { api: mocks.api as never, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onPrepare: () => {}, legacyDeferred: false, onDeferLegacy: () => {}, onOpenSong: () => {}, onMigratingChange: () => {} }
}

it('판정 중 보관한 .booth로 편집기가 열리면 보관한 음원은 버린다 — 나중에 시작 화면으로 돌아와도 만들어지지 않는다', async () => {
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle()
  ;(findElement(app.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name: '새 노래.mp3' }] } })
  command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
  answerFolders(decided); await settle()
  expect(editorId()).toBe('opened')
  command!({ type: 'close' }); await settle()
  expect(editorId()).toBeUndefined()
  expect(startProps()).toBeDefined()
  expect(mocks.api.addSong).not.toHaveBeenCalled()
})

it('판정 결과가 폴더 정하기이고 음원만 보관했으면 "이어서 진행" 안내를 한 번 보인다', async () => {
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  await settle()
  ;(findElement(app.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name: '새 노래.mp3' }] } }); await settle()
  answerFolders(unset); await settle()
  expect(notice.mock.calls).toEqual([[FOLDER_SETUP_RESUME]])
  const setup = findElement(start.tree, (item) => item.type === FolderSetup) as Element | undefined
  ;(setup!.props.onSaved as (state: FolderSettingsState) => void)(decided); await settle()
  expect(mocks.api.addSong).toHaveBeenCalledWith('/drop/새 노래.mp3', '새 노래')
})

it('시작 화면이 보이지 않으면(실행 환경 준비 전 등) 폴더 판정 중으로 갇히지 않는다', async () => {
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  mocks.runtime = { status: 'checking', startedAt: 1 }
  await settle()
  expect(startProps()).toBeUndefined()
  command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/a.booth', {})
})
