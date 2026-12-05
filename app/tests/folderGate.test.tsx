import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ProjectCommand } from '@shared/ipc'
import type { FolderSettingsState } from '@shared/writeAccess'
import { findElement, HookHarness, type Element } from './hookHarness'

// App과 실제 StartScreen을 각각 하네스로 그리고, StartScreen에는 App이 내려 준 props(onFolderSetupChange 등)를 그대로 넘긴다.
const mocks = vi.hoisted(() => ({ api: {} as Record<string, ReturnType<typeof vi.fn>> }))
vi.mock('react', async (original) => { const harness = await import('./hookHarness'); return { ...await original<typeof import('react')>(), ...harness, useMemo: (factory: () => unknown, deps: unknown[]) => harness.useCallback(factory, deps)() } })
vi.mock('@/lib/sidecarContext', () => ({ useSidecar: () => ({ status: 'ready', baseUrl: 'http://localhost', token: 'token' }) }))
vi.mock('@/lib/runtimeContext', () => ({ useRuntime: () => ({ status: 'ready', variant: 'development' }) }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: [], error: null, revision: 1, refresh: async () => true }) }))
const notice = vi.hoisted(() => vi.fn())
vi.mock('@/components/notice', () => ({ showNotice: notice }))
vi.mock('@/lib/api', async (original) => ({ ...await original<typeof import('@/lib/api')>(), createApi: () => mocks.api }))
import App from '@/App'
import { StartScreen } from '@/features/start/StartScreen'
import { FolderSetup } from '@/features/start/FolderSettings'
import { IconAction } from '@/features/songs/IconAction'

const unset: FolderSettingsState = { projectFolder: null, exportFolder: null, suggested: { projectFolder: '/docs/thebooth', exportFolder: '/docs/thebooth/내보내기' } }
let command: ((value: ProjectCommand) => void) | undefined
let answerFolders: (value: FolderSettingsState) => void = () => {}
const bridge = {
  onProjectCommand: vi.fn((callback: (value: ProjectCommand) => void) => { command = callback; return () => {} }),
  projectReady: vi.fn(async () => {}),
  addRecentProject: vi.fn(async () => {}),
  setProjectWindow: vi.fn(async () => {}),
  setMigrating: vi.fn(async () => {}),
  getFolderSettings: vi.fn(() => new Promise<FolderSettingsState>((resolve) => { answerFolders = resolve }))
}
const harnesses: HookHarness[] = []
beforeEach(() => {
  notice.mockClear()
  mocks.api = { openProject: vi.fn(async () => ({ song: { id: 'opened' }, recovered: false, restored: false })), recentProjects: vi.fn(async () => []), legacySongs: vi.fn(async () => []) }
  vi.stubGlobal('window', { thebooth: bridge, addEventListener: () => {}, removeEventListener: () => {}, setInterval: () => 0, clearInterval: () => {} })
})
afterEach(() => { for (const harness of harnesses.splice(0)) harness.unmount(); command = undefined; vi.unstubAllGlobals() })

it('폴더 설정을 읽는 중(판정 전)에 온 열기 요청은 바로 열지 않고, 폴더를 정한 뒤 연다', async () => {
  const app = new HookHarness(() => App()); harnesses.push(app); await app.flush()
  const startProps = () => findElement(app.tree, (item) => item.type === StartScreen)?.props as Parameters<typeof StartScreen>[0] | undefined
  const start = new HookHarness(() => StartScreen(startProps()!)); harnesses.push(start)
  // StartScreen이 사라지면(편집기를 열면) 더 그리지 않는다
  const settle = async () => { for (let i = 0; i < 4; i += 1) { if (startProps()) await start.flush(); app.rerender(); await app.flush(); start.rerender() } }
  await settle()
  // 아직 설정을 읽는 중: 톱니바퀴가 없고, Finder 열기는 보관만 한다
  expect(findElement(start.tree, (item) => item.props.role === 'status')).toBeDefined()
  expect(findElement(app.tree, (item) => item.type === IconAction && item.props.label === '환경 설정')).toBeUndefined()
  command!({ type: 'open-path', path: '/finder/first.booth' }); await settle()
  expect(mocks.api.openProject).not.toHaveBeenCalled()
  // 설정을 읽어 보니 폴더를 정하지 않았다: 여전히 열지 않는다
  answerFolders(unset); await settle()
  const setup = findElement(start.tree, (item) => item.type === FolderSetup) as Element | undefined
  expect(setup).toBeDefined()
  expect(mocks.api.openProject).not.toHaveBeenCalled()
  // [이 위치로 시작]으로 저장하면 보관한 파일을 연다
  ;(setup!.props.onSaved as (state: FolderSettingsState) => void)({ ...unset, projectFolder: '/a', exportFolder: '/b' }); await settle()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/first.booth', {})
})

it('폴더 설정을 읽지 못하면(null) 막지 않는다', async () => {
  bridge.getFolderSettings.mockImplementationOnce(async () => { throw new Error('IPC 실패') })
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const app = new HookHarness(() => App()); harnesses.push(app); await app.flush()
  const startProps = () => findElement(app.tree, (item) => item.type === StartScreen)?.props as Parameters<typeof StartScreen>[0]
  const start = new HookHarness(() => StartScreen(startProps())); harnesses.push(start)
  for (let i = 0; i < 4; i += 1) { await start.flush(); app.rerender(); await app.flush(); start.rerender() }
  expect(findElement(app.tree, (item) => item.type === IconAction && item.props.label === '환경 설정')).toBeDefined()
  command!({ type: 'open-path', path: '/finder/b.booth' }); await app.flush(); await app.flush()
  expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/b.booth', {})
  error.mockRestore()
})
