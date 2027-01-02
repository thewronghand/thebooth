import { Button, Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectCommand, WindowLayout } from '@shared/ipc'
import { findElement, HookHarness, type Element } from './hookHarness'

const mocks = vi.hoisted(() => ({
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  sidecar: { status: 'ready', baseUrl: 'http://localhost', token: 'token' } as Record<string, unknown>
}))
vi.mock('react', async (original) => { const harness = await import('./hookHarness'); return { ...await original<typeof import('react')>(), ...harness, useMemo: (factory: () => unknown, deps: unknown[]) => harness.useCallback(factory, deps)() } })
vi.mock('@/lib/sidecarContext', async () => (await import('./sidecarMock')).sidecarMock(() => mocks.sidecar))
vi.mock('@/lib/runtimeContext', () => ({ useRuntime: () => ({ status: 'ready', variant: 'development' }) }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: [], error: null, pullJobs: {}, refresh: async () => 'ok' }) }))
vi.mock('@/hooks/useJobs', () => ({ useJobs: () => ({}), useJobRestart: () => () => {} }))
const notice = vi.hoisted(() => vi.fn())
vi.mock('@/components/notice', () => ({ showNotice: notice }))
vi.mock('@/lib/api', async (original) => ({ ...await original<typeof import('@/lib/api')>(), createApi: () => mocks.api }))
import App from '@/App'
import { EngineStatus } from '@/features/prepare/EngineStatus'
import { FOLDER_SETUP_FIRST } from '@/features/shell/notices'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { StartScreen, type FolderGate } from '@/features/start/StartScreen'
import { SettingsModal } from '@/features/prepare/SettingsModal'
import { IconAction } from '@/features/songs/IconAction'
import { AppIcon } from '@/components/AppIcon'
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import { ApiError } from '@/lib/api'
import { createLeaveGuards, type LeaveDecision, type LeaveReason, type RegisterLeaveGuard } from '@/features/editor/leaveGuards'
import type { ProjectHandle, ProjectStatus, RegisterProject } from '@/features/editor/projectSave'

let harness: HookHarness | undefined
let command: ((value: ProjectCommand) => void) | undefined
const bridge = {
  onProjectCommand: vi.fn((callback: (value: ProjectCommand) => void) => { command = callback; return () => {} }),
  projectReady: vi.fn(async () => {}),
  setWindowLayout: vi.fn<(layout: WindowLayout) => Promise<void>>(async () => {}),
  openProjectDialog: vi.fn(async (): Promise<string | null> => '/docs/노래.booth'),
  addRecentProject: vi.fn(async () => {}),
  openFile: vi.fn(async (): Promise<string | null> => '/music/원곡.wav'),
  pathForFile: vi.fn((file: { name: string }) => `/drop/${file.name}`),
  closeWindow: vi.fn(async () => {}),
  proceedClose: vi.fn(async () => {}),
  cancelClose: vi.fn(async () => {}),
  setProjectWindow: vi.fn(async () => {}),
  saveProjectDialog: vi.fn(async (): Promise<string | null> => '/docs/저장.booth'),
  setMigrating: vi.fn(async () => {}),
  startRecording: vi.fn(async () => 'recording'),
  appendRecording: vi.fn(async () => {}),
  discardRecording: vi.fn(async () => {})
}
const intervals = new Map<number, () => void>()
let intervalId = 0
function tickIntervals(): void { for (const callback of [...intervals.values()]) callback() }
beforeEach(() => {
  intervals.clear()
  shownStart = undefined
  notice.mockClear()
  for (const fn of Object.values(bridge)) fn.mockClear()
  mocks.api = { createProject: vi.fn(), addSong: vi.fn(), openProject: vi.fn() }
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  vi.stubGlobal('window', { thebooth: bridge, addEventListener: () => {}, removeEventListener: () => {} })
  vi.stubGlobal('setInterval', (callback: () => void) => { intervalId += 1; intervals.set(intervalId, callback); return intervalId })
  vi.stubGlobal('clearInterval', (id: number) => { intervals.delete(id) })
})
afterEach(() => { harness?.unmount(); harness = undefined; command = undefined; vi.unstubAllGlobals() })

let shownStart: Element | undefined
async function reportFolders(): Promise<void> {
  if (!harness) return
  const found = findElement(harness.tree, (item) => item.type === StartScreen)
  if (found && !shownStart) {
    shownStart = found
    ;(found.props.onFolderSetupChange as (gate: FolderGate) => void)(false); await harness.flush()
  } else if (!found && shownStart) {
    const gone = shownStart
    shownStart = undefined
    ;(gone.props.onFolderSetupChange as (gate: FolderGate) => void)('loading'); await harness.flush()
  }
}
async function mount(): Promise<HookHarness> {
  harness = new HookHarness(() => App()); await harness.flush(); await reportFolders()
  return harness
}
async function settle(): Promise<void> { for (let i = 0; i < 4; i += 1) { await harness!.flush(); await reportFolders() } }
function start(): Element {
  const found = findElement(harness!.tree, (item) => item.type === StartScreen)
  if (!found) throw new Error('시작 화면이 없습니다.')
  return found
}
function editorId(): unknown { return findElement(harness!.tree, (item) => item.type === EditorContainer)?.props.id }
function dialog(title: string): Element {
  const found = findElement(harness!.tree, (item) => item.type === Modal && item.props.title === title)
  if (!found) throw new Error(`확인 창이 없습니다: ${title}`)
  return found
}
function choose(title: string, label: string): void {
  const button = findElement(dialog(title).props.footer as ReactNode, (item) => item.props.children === label && typeof item.props.onClick === 'function')
  if (!button) throw new Error(`버튼이 없습니다: ${label}`)
  ;(button.props.onClick as () => void)()
}
function dirty(otherSource: boolean): ApiError {
  return new ApiError(409, '저장하지 않은 변경', [], { error: '저장하지 않은 변경', code: 'workspace_dirty', song_id: 'old', other_source: otherSource })
}
const opened = { song: { id: 'opened' }, recovered: false, restored: false }

describe('시작 화면', () => {
  it('앱을 켜면 곡 목록 대신 시작 화면을 보이고, 새로 만들기는 음원 없는 프로젝트를 만들어 편집기를 연다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    expect(editorId()).toBeUndefined()
    ;(start().props.onNew as () => void)(); await settle()
    expect(mocks.api.createProject).toHaveBeenCalledOnce()
    expect(mocks.api.addSong).not.toHaveBeenCalled()
    expect(editorId()).toBe('empty')
    expect((findElement(harness!.tree, (item) => item.type === EditorContainer)?.props.firstMakes as Set<string>).has('empty')).toBe(false)
  })

  it('열기… 대화상자로 고른 .booth를 열고 Dock 최근 항목에 등록한 뒤 편집기를 연다', async () => {
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    ;(start().props.onOpenDialog as () => void)(); await settle()
    expect(mocks.api.openProject).toHaveBeenCalledWith('/docs/노래.booth', {})
    expect(bridge.addRecentProject).toHaveBeenCalledWith('/docs/노래.booth')
    expect(editorId()).toBe('opened')
  })

  it('최근 항목을 누르면 그 경로를 연다', async () => {
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    ;(start().props.onOpenPath as (path: string) => void)('/docs/최근.booth'); await settle()
    expect(mocks.api.openProject).toHaveBeenCalledWith('/docs/최근.booth', {})
    expect(editorId()).toBe('opened')
  })

  it.each([['작업 공간 유지', 'keep_workspace'], ['파일 내용으로 열기', 'use_file']] as const)('저장하지 않은 작업 공간 충돌에서 %s를 고르면 그 값으로 다시 요청한다', async (label, value) => {
    mocks.api.openProject.mockRejectedValueOnce(dirty(false)).mockResolvedValueOnce(opened)
    await mount()
    ;(start().props.onOpenPath as (path: string) => void)('/docs/a.booth'); await settle()
    expect(dialog('저장하지 않은 작업이 있어요').props.open).toBe(true)
    choose('저장하지 않은 작업이 있어요', label); await settle()
    expect(mocks.api.openProject).toHaveBeenLastCalledWith('/docs/a.booth', { on_conflict: value })
    expect(editorId()).toBe('opened')
  })

  it('충돌 확인에서 취소하면 다시 요청하지 않고 시작 화면에 머문다', async () => {
    mocks.api.openProject.mockRejectedValueOnce(dirty(false))
    await mount()
    ;(start().props.onOpenPath as (path: string) => void)('/docs/a.booth'); await settle()
    choose('저장하지 않은 작업이 있어요', '취소'); await settle()
    expect(mocks.api.openProject).toHaveBeenCalledOnce()
    expect(editorId()).toBeUndefined()
    expect(findElement(harness!.tree, (item) => item.type === Modal && item.props.open === true)).toBeUndefined()
  })

  it('원곡이 다른 작업 공간이면 파일 내용으로 열어도 기존 작업을 따로 남긴다고 안내한다', async () => {
    mocks.api.openProject.mockRejectedValueOnce(dirty(true))
    await mount()
    ;(start().props.onOpenPath as (path: string) => void)('/docs/a.booth'); await settle()
    const text = JSON.stringify(findElement(dialog('저장하지 않은 작업이 있어요').props.children as ReactNode, (item) => item.type === 'div')?.props.children)
    expect(text).toContain('지우지 않고 따로 남겨')
    choose('저장하지 않은 작업이 있어요', '취소'); await settle()
  })

  it('원곡을 찾지 못하면 다시 연결할 파일을 고르게 하고 relink로 다시 요청한다', async () => {
    mocks.api.openProject.mockRejectedValueOnce(new ApiError(409, '원곡 파일을 찾을 수 없습니다: a.wav', [], { code: 'source_missing', source: { original_name: 'a.wav' } })).mockResolvedValueOnce(opened)
    await mount()
    ;(start().props.onOpenPath as (path: string) => void)('/docs/a.booth'); await settle()
    expect(dialog('원곡 파일 다시 연결').props.open).toBe(true)
    choose('원곡 파일 다시 연결', '원곡 파일 고르기'); await settle()
    expect(bridge.openFile).toHaveBeenCalledOnce()
    expect(mocks.api.openProject).toHaveBeenLastCalledWith('/docs/a.booth', { relink: '/music/원곡.wav' })
    expect(editorId()).toBe('opened')
  })

  it('다시 연결한 파일이 프로젝트의 원곡과 다르면 오류를 보이고 편집기를 열지 않는다', async () => {
    mocks.api.openProject
      .mockRejectedValueOnce(new ApiError(409, '원곡 없음', [], { code: 'source_missing', source: { original_name: 'a.wav' } }))
      .mockRejectedValueOnce(new ApiError(400, '프로젝트에 기록된 원곡과 다른 파일입니다.', [], { error: '프로젝트에 기록된 원곡과 다른 파일입니다.' }))
    await mount()
    ;(start().props.onOpenPath as (path: string) => void)('/docs/a.booth'); await settle()
    choose('원곡 파일 다시 연결', '원곡 파일 고르기'); await settle()
    expect(mocks.api.openProject).toHaveBeenCalledTimes(2)
    expect(editorId()).toBeUndefined()
    expect(findElement(harness!.tree, (item) => item.props.role === 'alert')?.props.children).toBe('프로젝트에 기록된 원곡과 다른 파일입니다.')
  })

  it('.booth를 끌어다 놓으면 열고, 음원을 놓으면 그 음원으로 새 프로젝트를 만든다', async () => {
    mocks.api.openProject.mockResolvedValue(opened)
    mocks.api.addSong.mockResolvedValue({ id: 'dropped' })
    await mount()
    const drop = (name: string) => (findElement(harness!.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name }] } })
    drop('곡.BOOTH'); await settle()
    expect(mocks.api.openProject).toHaveBeenCalledWith('/drop/곡.BOOTH', {})
    expect(editorId()).toBe('opened')
    command!({ type: 'close' }); await settle()
    drop('새 노래.mp3'); await settle()
    expect(mocks.api.addSong).toHaveBeenCalledWith('/drop/새 노래.mp3', '새 노래')
    expect(editorId()).toBe('dropped')
    expect((findElement(harness!.tree, (item) => item.type === EditorContainer)?.props.firstMakes as Set<string>).has('dropped')).toBe(true)
  })

  it('지원하지 않는 파일을 놓으면 안내만 한다', async () => {
    await mount()
    ;(findElement(harness!.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name: 'memo.txt' }] } }); await settle()
    expect(mocks.api.openProject).not.toHaveBeenCalled()
    expect(mocks.api.addSong).not.toHaveBeenCalled()
    expect(findElement(harness!.tree, (item) => item.props.role === 'alert')).toBeDefined()
  })
})

describe('파일 메뉴 명령', () => {
  it('new·open·open-path를 처리한다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    expect(bridge.projectReady).toHaveBeenCalledOnce()
    command!({ type: 'new' }); await settle()
    expect(editorId()).toBe('empty')
    command!({ type: 'open' }); await settle()
    expect(bridge.openProjectDialog).toHaveBeenCalledOnce()
    expect(editorId()).toBe('opened')
    command!({ type: 'open-path', path: '/finder/b.booth' }); await settle()
    expect(mocks.api.openProject).toHaveBeenLastCalledWith('/finder/b.booth', {})
  })

  it('close는 열린 프로젝트가 있으면 시작 화면으로, 없으면 창을 닫는다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    command!({ type: 'new' }); await settle()
    command!({ type: 'close' }); await settle()
    expect(editorId()).toBeUndefined()
    expect(bridge.closeWindow).not.toHaveBeenCalled()
    command!({ type: 'close' }); await settle()
    expect(bridge.closeWindow).toHaveBeenCalledOnce()
  })

  it('편집기가 없으면 close-request는 바로 진행하고 save·save-as는 아무것도 하지 않는다', async () => {
    await mount()
    command!({ type: 'close-request', reason: 'close' })
    command!({ type: 'save' }); command!({ type: 'save-as' }); await settle()
    expect(bridge.proceedClose).toHaveBeenCalledOnce()
    expect(bridge.cancelClose).not.toHaveBeenCalled()
    expect(bridge.saveProjectDialog).not.toHaveBeenCalled()
    expect(Object.values(mocks.api).every((fn) => fn.mock.calls.length === 0)).toBe(true)
  })

  it('처리 엔진이 준비되기 전에 온 열기 요청은 준비되면 연다', async () => {
    mocks.sidecar = { status: 'starting' }
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    command!({ type: 'open-path', path: '/finder/early.booth' }); await settle()
    expect(mocks.api.openProject).not.toHaveBeenCalled()
    mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
    harness!.rerender(); await settle()
    expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/early.booth', {})
    expect(editorId()).toBe('opened')
  })
})

describe('편집기 떠나기 확인 체인', () => {
  async function editorWithGuard(answer: boolean) {
    mocks.api.createProject.mockResolvedValueOnce({ id: 'first' }).mockResolvedValue({ id: 'second' })
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    command!({ type: 'new' }); await settle()
    expect(editorId()).toBe('first')
    const guard = vi.fn(async (): Promise<LeaveDecision> => answer)
    const register = findElement(harness!.tree, (item) => item.type === EditorContainer)!.props.registerLeaveGuard as RegisterLeaveGuard
    register({ ask: guard })
    return guard
  }

  it.each([
    ['new', { type: 'new' }],
    ['open-path', { type: 'open-path', path: '/finder/b.booth' }],
    ['close', { type: 'close' }]
  ] as const)('%s 명령은 확인을 거치고, 취소하면 편집기를 그대로 둔다', async (_, value) => {
    const guard = await editorWithGuard(false)
    command!(value); await settle()
    expect(guard).toHaveBeenCalledOnce()
    expect(editorId()).toBe('first')
    expect(mocks.api.createProject).toHaveBeenCalledOnce()
    expect(mocks.api.openProject).not.toHaveBeenCalled()
    expect(bridge.closeWindow).not.toHaveBeenCalled()
  })

  it.each([
    ['new', { type: 'new' }, 'second'],
    ['open-path', { type: 'open-path', path: '/finder/b.booth' }, 'opened'],
    ['close', { type: 'close' }, undefined]
  ] as const)('%s 명령은 확인하면 이동한다', async (_, value, expected) => {
    const guard = await editorWithGuard(true)
    command!(value); await settle()
    expect(guard).toHaveBeenCalledOnce()
    expect(editorId()).toBe(expected)
    expect(bridge.closeWindow).not.toHaveBeenCalled()
  })

  it('open 명령은 파일을 고른 뒤 확인을 묻고, 대화상자를 취소하면 묻지 않는다', async () => {
    const guard = await editorWithGuard(false)
    bridge.openProjectDialog.mockResolvedValueOnce(null)
    command!({ type: 'open' }); await settle()
    expect(guard).not.toHaveBeenCalled()
    command!({ type: 'open' }); await settle()
    expect(guard).toHaveBeenCalledOnce()
    expect(mocks.api.openProject).not.toHaveBeenCalled()
    expect(editorId()).toBe('first')
  })

  it('편집기의 시작 화면 돌아가기도 같은 확인을 거친다', async () => {
    const guard = await editorWithGuard(false)
    const back = () => (findElement(harness!.tree, (item) => item.type === EditorContainer)!.props.onBack as () => void)()
    back(); await settle()
    expect(guard).toHaveBeenCalledOnce()
    expect(editorId()).toBe('first')
    guard.mockResolvedValue(true)
    back(); await settle()
    expect(editorId()).toBeUndefined()
  })
})

describe('열기 요청 대기열·실패 안내', () => {
  it('열기 중에 들어온 open-path는 끝난 뒤 순서대로 열고 같은 경로는 한 번만 연다', async () => {
    let finish!: (value: typeof opened) => void
    mocks.api.openProject.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve })).mockResolvedValue(opened)
    await mount()
    command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
    command!({ type: 'open-path', path: '/finder/b.booth' })
    command!({ type: 'open-path', path: '/finder/c.booth' })
    command!({ type: 'open-path', path: '/finder/b.booth' }); await settle()
    expect(mocks.api.openProject).toHaveBeenCalledOnce()
    finish(opened); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/a.booth', '/finder/b.booth', '/finder/c.booth'])
  })

  it('대기열은 한 번에 하나만 꺼내 연다: 앞 열기가 끝나기 전에는 다음 열기 IPC를 보내지 않는다', async () => {
    const finishes: Array<(value: typeof opened) => void> = []
    mocks.api.openProject.mockImplementation(() => new Promise((resolve) => { finishes.push(resolve) }))
    await mount()
    command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
    command!({ type: 'open-path', path: '/finder/b.booth' })
    command!({ type: 'open-path', path: '/finder/c.booth' }); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/a.booth'])
    finishes[0]!(opened); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/a.booth', '/finder/b.booth'])
    finishes[1]!(opened); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/a.booth', '/finder/b.booth', '/finder/c.booth'])
    finishes[2]!(opened); await settle(); await settle()
    expect(mocks.api.openProject).toHaveBeenCalledTimes(3)
  })

  it('시작 화면에서 연 파일을 여는 동안 온 열기 요청은 그 열기가 실패해 시작 화면에 남아도 끝나면 연다', async () => {
    let fail!: (reason: unknown) => void
    mocks.api.openProject.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject })).mockResolvedValue(opened)
    await mount()
    ;(start().props.onOpenPath as (path: string) => void)('/recent/a.booth'); await settle()
    command!({ type: 'open-path', path: '/finder/b.booth' }); await settle()
    expect(mocks.api.openProject).toHaveBeenCalledOnce()
    fail(new Error('열기 실패')); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/recent/a.booth', '/finder/b.booth'])
  })

  it('시작 화면에서 새로 만드는 동안 온 열기 요청은 만들기가 실패해 시작 화면에 남아도 끝나면 연다', async () => {
    let fail!: (reason: unknown) => void
    mocks.api.createProject.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject }))
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    ;(start().props.onNew as () => void)(); await settle()
    command!({ type: 'open-path', path: '/finder/b.booth' }); await settle()
    expect(mocks.api.openProject).not.toHaveBeenCalled()
    fail(new Error('만들기 실패')); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/b.booth'])
    expect(editorId()).toBe('opened')
  })

  it('떠나기 확인 중에 온 열기 요청은 확인을 취소하면 꺼내 다시 묻는다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'first' })
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    command!({ type: 'new' }); await settle()
    let answer!: (value: LeaveDecision) => void
    const guard = vi.fn((): Promise<LeaveDecision> => new Promise((resolve) => { answer = resolve }))
    ;(findElement(harness!.tree, (item) => item.type === EditorContainer)!.props.registerLeaveGuard as RegisterLeaveGuard)({ ask: guard })
    command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
    command!({ type: 'open-path', path: '/finder/b.booth' }); await settle()
    expect(guard).toHaveBeenCalledOnce()
    answer(false); await settle(); await settle()
    expect(guard).toHaveBeenCalledTimes(2)
    answer(true); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/b.booth'])
  })

  it('같은 틈에 연달아 온 열기 요청은 앞 열기가 진행 중이면 뒤 요청을 버린다', async () => {
    const finishes: Array<(value: typeof opened) => void> = []
    mocks.api.openProject.mockImplementation(() => new Promise((resolve) => { finishes.push(resolve) }))
    await mount()
    command!({ type: 'open-path', path: '/finder/a.booth' })
    command!({ type: 'open-path', path: '/finder/b.booth' }); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/a.booth'])
    finishes[0]!(opened); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/a.booth'])
    expect(editorId()).toBe('opened')
  })

  it('열기를 시작한 직후(다시 그리기 전) 온 새로 만들기는 무시하고 그 열기만 연다', async () => {
    let finish!: (value: typeof opened) => void
    mocks.api.openProject.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    command!({ type: 'open-path', path: '/finder/a.booth' })
    command!({ type: 'new' }); await settle()
    finish(opened); await settle(); await settle()
    expect(mocks.api.createProject).not.toHaveBeenCalled()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/a.booth'])
    expect(editorId()).toBe('opened')
  })

  it('편집기가 열린 채 같은 틈에 연달아 온 열기 요청은 앞 요청이 떠나기 확인 중이라 뒤 요청이 막혀 버려진다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'first' })
    mocks.api.openProject.mockImplementation(async (path: string) => ({ song: { id: path === '/finder/a.booth' ? 'a' : 'b' }, recovered: false, restored: false }))
    await mount()
    command!({ type: 'new' }); await settle()
    expect(editorId()).toBe('first')
    command!({ type: 'open-path', path: '/finder/a.booth' })
    command!({ type: 'open-path', path: '/finder/b.booth' }); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/a.booth'])
    expect(editorId()).toBe('a')
  })

  it('편집기가 열린 채 처리 엔진이 다시 시작되는 동안 온 열기 요청은 엔진이 돌아오면 연다', async () => {
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    command!({ type: 'open-path', path: '/finder/first.booth' }); await settle()
    expect(editorId()).toBe('opened')
    mocks.sidecar = { status: 'starting' }
    harness!.rerender(); await settle()
    command!({ type: 'open-path', path: '/finder/during.booth' }); await settle()
    expect(mocks.api.openProject).toHaveBeenCalledOnce()
    mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token2' }
    harness!.rerender(); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/first.booth', '/finder/during.booth'])
  })

  it('편집기가 열린 채 처리 엔진이 돌아온 직후 다시 그리기 전에 온 열기 요청도 돌아온 엔진으로 연다', async () => {
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    command!({ type: 'open-path', path: '/finder/first.booth' }); await settle()
    mocks.sidecar = { status: 'starting' }
    harness!.rerender(); await settle()
    const ready = { status: 'ready', baseUrl: 'http://localhost', token: 'token2' }
    mocks.sidecar = ready
    ;(await import('@/lib/sidecarContext') as unknown as { emitSidecar: (state: unknown) => void }).emitSidecar(ready)
    command!({ type: 'open-path', path: '/finder/now.booth' }); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/first.booth', '/finder/now.booth'])
  })

  it('처리 엔진 준비 전 여러 열기 요청을 순서대로 보관한다', async () => {
    mocks.sidecar = { status: 'starting' }
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    command!({ type: 'open-path', path: '/finder/1.booth' })
    command!({ type: 'open-path', path: '/finder/2.booth' }); await settle()
    mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
    harness!.rerender(); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/1.booth', '/finder/2.booth'])
  })

  it.each([
    [new Error("Error invoking remote method 'project:open-dialog': Error: .booth 파일만 열 수 있습니다."), '.booth 프로젝트 파일만 열 수 있습니다. 프로젝트 파일을 골라 주세요.'],
    [new Error('IPC 실패'), '열기 대화상자를 띄우지 못했습니다. 다시 시도해 주세요.']
  ])('열기 대화상자 실패를 이유에 따라 안내한다', async (reason, text) => {
    bridge.openProjectDialog.mockRejectedValueOnce(reason)
    await mount()
    ;(start().props.onOpenDialog as () => void)(); await settle()
    expect(findElement(harness!.tree, (item) => item.props.role === 'alert')?.props.children).toBe(text)
  })

  it('창 닫기·닫기 진행 IPC가 실패하면 콘솔에 남긴다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    bridge.closeWindow.mockRejectedValueOnce(new Error('닫기 실패'))
    bridge.proceedClose.mockRejectedValueOnce(new Error('진행 실패'))
    await mount()
    command!({ type: 'close' }); command!({ type: 'close-request', reason: 'close' }); await settle()
    expect(log).toHaveBeenCalledTimes(2)
    log.mockRestore()
  })
})

describe('환경 설정 진입', () => {
  const header = () => findElement(harness!.tree, (item) => item.type === 'header')!
  const prepareButton = () => findElement(header(), (item) => item.type === IconAction && item.props.label === '환경 설정')
  const settings = () => findElement(harness!.tree, (item) => item.type === SettingsModal)!
  it('시작 화면에는 앱 머리글이 없고(시작 화면이 자기 사이드바를 그린다), 편집 화면 헤더는 앱 아이콘·thebooth 제목·회색 부제와 톱니바퀴 버튼이며 예전 머리글 문구는 없다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    expect(findElement(harness!.tree, (item) => item.type === 'header')).toBeUndefined()
    command!({ type: 'new' }); await settle()
    const html = JSON.stringify(header(), (key, value: unknown) => key === '_owner' || key === '_store' ? undefined : typeof value === 'function' ? (value as { name?: string }).name : value)
    expect(findElement(header(), (item) => item.type === AppIcon)).toBeDefined()
    expect(findElement(header(), (item) => item.type === 'h1')?.props.children).toBe('thebooth')
    const subtitle = findElement(header(), (item) => item.type === 'p')!
    expect(subtitle.props.className).toContain('text-slate-500')
    expect(String(subtitle.props.children)).toContain('난이제TJ가')
    expect(html).not.toContain('나만의 노래방 연습')
    expect(prepareButton()?.props.icon).toBe('settings')
    expect(String((harness!.tree as Element).props.className)).not.toContain('bg-slate-50')
  })

  it('톱니바퀴는 환경 설정 모달을 열고, 닫으면 열려 있던 편집기로 돌아온다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    expect(settings().props.open).toBe(false)
    command!({ type: 'new' }); await settle()
    ;(prepareButton()!.props.onClick as () => void)(); await settle()
    expect(settings().props.open).toBe(true)
    expect(settings().props.projectOpen).toBe(true)
    expect(findElement(harness!.tree, (item) => item.type === EditorContainer)?.props.visible).toBe(false)
    ;(settings().props.onClose as () => void)(); await settle()
    expect(settings().props.open).toBe(false)
    expect(findElement(harness!.tree, (item) => item.type === EditorContainer)?.props.visible).toBe(true)
    expect(editorId()).toBe('empty')
  })

  it('편집기(만들기 모달 등)의 준비 경로와 시작 화면 안내도 같은 모달을 연다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    ;(start().props.onPrepare as () => void)(); await settle()
    expect(settings().props.open).toBe(true)
    expect(settings().props.projectOpen).toBe(false)
    expect(settings().props.tab).toBe('environment')
    ;(settings().props.onClose as () => void)(); await settle()
    ;(start().props.onSettings as () => void)(); await settle()
    expect(settings().props).toMatchObject({ open: true, tab: 'general' })
    ;(settings().props.onClose as () => void)(); await settle()
    command!({ type: 'new' }); await settle()
    ;(findElement(harness!.tree, (item) => item.type === EditorContainer)!.props.onPrepare as () => void)(); await settle()
    expect(settings().props.open).toBe(true)
  })

  it('처리 엔진이 없을 때 준비 창 헤더의 톱니바퀴로 환경 설정을 연다', async () => {
    mocks.sidecar = { status: 'failed', message: '오류', stderrTail: [] }
    await mount()
    ;(prepareButton()!.props.onClick as () => void)(); await settle()
    expect(settings().props.open).toBe(true)
  })
})

describe('폴더 정하기 단계 동안 막기', () => {
  const header = () => findElement(harness!.tree, (item) => item.type === 'header')!
  const gear = () => findElement(header(), (item) => item.type === IconAction && item.props.label === '환경 설정')
  const settings = () => findElement(harness!.tree, (item) => item.type === SettingsModal)!
  async function enterSetup(): Promise<void> {
    await mount()
    ;(start().props.onFolderSetupChange as (gate: FolderGate) => void)('setup'); await settle()
  }
  it('톱니바퀴를 숨기고, 환경 설정 링크·메뉴 새로 만들기·열기·끌어다 놓기는 안내만 한다', async () => {
    await enterSetup()
    expect(gear()).toBeUndefined()
    ;(start().props.onPrepare as () => void)(); await settle()
    expect(settings().props.open).toBe(false)
    command!({ type: 'new' }); command!({ type: 'open' }); await settle()
    ;(findElement(harness!.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name: '새 노래.mp3' }] } }); await settle()
    expect(mocks.api.createProject).not.toHaveBeenCalled()
    expect(mocks.api.addSong).not.toHaveBeenCalled()
    expect(bridge.openProjectDialog).not.toHaveBeenCalled()
    expect(notice.mock.calls.filter(([text]) => text === FOLDER_SETUP_FIRST)).toHaveLength(4)
  })
  it('Finder 열기 요청은 보관했다가 폴더를 정하면 연다', async () => {
    mocks.api.openProject.mockResolvedValue(opened)
    await enterSetup()
    command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
    expect(mocks.api.openProject).not.toHaveBeenCalled()
    ;(start().props.onFolderSetupChange as (gate: FolderGate) => void)(false); await settle()
    expect(gear()).toBeDefined()
    expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/a.booth', {})
  })
})

describe('r3: 다시 마운트·오류 정리·막힘 안내·탭 복귀·엔진 없음', () => {
  const container = () => findElement(harness!.tree, (item) => item.type === EditorContainer)
  const alert = () => findElement(harness!.tree, (item) => item.props.role === 'alert')
  const register = () => container()!.props.registerLeaveGuard as RegisterLeaveGuard

  it('같은 곡 id를 다시 열어도 편집기를 다시 마운트한다(key가 바뀜)', async () => {
    mocks.api.openProject.mockResolvedValue(opened)
    mocks.api.createProject.mockResolvedValue({ id: 'opened' })
    await mount()
    command!({ type: 'open-path', path: '/docs/a.booth' }); await settle()
    const first = container()!.key
    command!({ type: 'open-path', path: '/docs/a.booth' }); await settle()
    const second = container()!.key
    expect(container()!.props.id).toBe('opened')
    expect(second).not.toBe(first)
    command!({ type: 'new' }); await settle()
    expect(container()!.key).not.toBe(second)
  })

  it('열기 오류는 시작 화면으로 돌아가거나 환경 설정으로 가면 지운다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    mocks.api.openProject.mockRejectedValue(new ApiError(400, '프로젝트 파일을 읽을 수 없습니다.'))
    await mount()
    command!({ type: 'new' }); await settle()
    command!({ type: 'open-path', path: '/docs/bad.booth' }); await settle()
    expect(alert()?.props.children).toBe('프로젝트 파일을 읽을 수 없습니다.')
    command!({ type: 'close' }); await settle()
    expect(alert()).toBeUndefined()
    ;(start().props.onOpenPath as (path: string) => void)('/docs/bad.booth'); await settle()
    expect(alert()).toBeDefined()
    ;(start().props.onPrepare as () => void)(); await settle()
    expect(alert()).toBeUndefined()
  })

  it('확인 체인이 막히면(blocked) 이유를 안내하고, 조용한 취소(false)는 안내하지 않는다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    command!({ type: 'new' }); await settle()
    const ask = vi.fn(async (): Promise<LeaveDecision> => ({ blocked: '저장 중이라 지금은 이동할 수 없어요.' }))
    register()({ ask })
    command!({ type: 'close' }); await settle()
    expect(notice).toHaveBeenCalledWith('저장 중이라 지금은 이동할 수 없어요.')
    expect(editorId()).toBe('empty')
    ask.mockResolvedValue(false)
    command!({ type: 'close' }); await settle()
    expect(notice).toHaveBeenCalledOnce()
    expect(editorId()).toBe('empty')
  })

  it('close-request: 막힘(blocked)이면 막힘이 남은 동안 cancelClose를 미루고, 사용자 취소(false)는 바로 cancelClose한다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    command!({ type: 'new' }); await settle()
    let busy = true
    const ask = vi.fn(async (): Promise<LeaveDecision> => ({ blocked: '저장 중이라 지금은 닫을 수 없어요.' }))
    register()({ ask, busy: () => busy })
    command!({ type: 'close-request', reason: 'close' }); await settle()
    expect(notice).toHaveBeenCalledWith('저장 중이라 지금은 닫을 수 없어요.')
    tickIntervals(); await settle()
    expect(bridge.cancelClose).not.toHaveBeenCalled()
    expect(bridge.proceedClose).not.toHaveBeenCalled()
    busy = false
    tickIntervals(); await settle()
    expect(bridge.cancelClose).toHaveBeenCalledOnce()
    ask.mockResolvedValueOnce(false)
    command!({ type: 'close-request', reason: 'close' }); await settle()
    expect(bridge.cancelClose).toHaveBeenCalledTimes(2)
    expect(intervals.size).toBe(0)
    expect(bridge.proceedClose).not.toHaveBeenCalled()
    expect(editorId()).toBe('empty')
  })

  it('처리 엔진이 멈추면 편집기를 숨긴 채 남기고, 내보내지 않은 녹음이 있으면 닫기 전에 묻는다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    command!({ type: 'new' }); await settle()
    recordingDesk.recorderFor('empty', () => {}).add({ at: 0, pcm: new Int16Array(8192 * 3) }, 0, (from, until) => [{ from, until, position: 0, semitones: 0, vocals: false }])
    await recordingDesk.keep('empty')
    mocks.sidecar = { status: 'failed', message: '오류', stderrTail: [] }
    harness!.rerender(); await settle()
    expect(editorId()).toBe('empty')
    expect(findElement(harness!.tree, (item) => item.type === EditorContainer)?.props.visible).toBe(false)
    expect(bridge.setProjectWindow).toHaveBeenLastCalledWith({ path: null, title: null, dirty: false, unsaved: true })
    command!({ type: 'close-request', reason: 'close' }); await settle()
    expect(dialog('녹음 버리기').props.open).toBe(true); expect(bridge.proceedClose).not.toHaveBeenCalled()
    ;(dialog('녹음 버리기').props.onClose as () => void)(); await settle()
    expect(bridge.cancelClose).toHaveBeenCalledOnce(); expect(recordingDesk.anyUnsaved()).toBe('empty')
    command!({ type: 'close-request', reason: 'close' }); await settle()
    choose('녹음 버리기', '버리고 닫기'); await settle()
    expect(bridge.proceedClose).toHaveBeenCalledOnce(); expect(bridge.discardRecording).toHaveBeenCalledWith('recording')
    expect(bridge.setProjectWindow).toHaveBeenLastCalledWith(null)
  })

  it('떠나기 확인 중 예외가 나면 일반 안내를 띄우고, 창 닫기면 대기를 비운다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    command!({ type: 'new' }); await settle()
    register()({ ask: async () => { throw new Error('터짐') } })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    command!({ type: 'close-request', reason: 'quit' }); await settle()
    expect(notice).toHaveBeenCalledWith('닫기 확인 중 문제가 생겼어요. 다시 시도해 주세요.')
    expect(bridge.cancelClose).toHaveBeenCalledOnce()
    expect(bridge.proceedClose).not.toHaveBeenCalled()
    command!({ type: 'close' }); await settle()
    expect(notice).toHaveBeenCalledTimes(2)
    expect(editorId()).toBe('empty')
    error.mockRestore()
  })

  it('환경 설정 모달에서 떠나기를 취소하면 모달을 다시 연다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    command!({ type: 'new' }); await settle()
    let answer!: (value: LeaveDecision) => void
    register()({ ask: () => new Promise((resolve) => { answer = resolve }) })
    ;(findElement(findElement(harness!.tree, (item) => item.type === 'header')!, (item) => item.props.label === '환경 설정')!.props.onClick as () => void)(); await settle()
    const settings = () => findElement(harness!.tree, (item) => item.type === SettingsModal)!
    expect(container()!.props.visible).toBe(false)
    command!({ type: 'close' }); await settle()
    expect(container()!.props.visible).toBe(true)
    expect(settings().props.open).toBe(false)
    answer(false); await settle()
    expect(container()!.props.visible).toBe(false)
    expect(settings().props.open).toBe(true)
    expect(editorId()).toBe('empty')
  })

  it('처리 엔진이 없으면 새로 만들기·열기… 명령은 확인 전에 안내하고 멈춘다', async () => {
    mocks.sidecar = { status: 'starting' }
    await mount()
    command!({ type: 'new' }); await settle()
    expect(alert()?.props.children).toBe('처리 엔진이 준비되면 프로젝트를 만들거나 열 수 있습니다.')
    command!({ type: 'open' }); await settle()
    expect(bridge.openProjectDialog).not.toHaveBeenCalled()
    expect(mocks.api.createProject).not.toHaveBeenCalled()
  })

  it('편집기를 연 채 처리 엔진이 꺼지면 설명 없이 [환경 설정] 버튼만 남긴다', async () => {
    const texts = () => { const found: unknown[] = []; findElement(harness!.tree, (item) => { found.push(item.props.children); return false }); return found }
    const prepare = () => findElement(harness!.tree, (item) => item.type === Button && item.props.children === '환경 설정')
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    command!({ type: 'new' }); await settle()
    expect(prepare()).toBeUndefined()
    mocks.sidecar = { status: 'starting' }; harness!.rerender(); await settle()
    expect(texts()).not.toContain('처리 엔진이 준비되면 프로젝트를 만들거나 열 수 있습니다.')
    ;(prepare()!.props.onClick as () => void)(); await settle()
    expect(findElement(harness!.tree, (item) => item.type === SettingsModal)!.props.open).toBe(true)
  })
})

describe('떠나기 확인 체인 단위', () => {
  it('last(프로젝트 저장 확인)는 등록된 확인이 모두 승인한 뒤에만 묻고, last가 거절하면 onLeave를 부르지 않는다', async () => {
    const guards = createLeaveGuards()
    const left = vi.fn()
    let first: LeaveDecision = false
    guards.register({ ask: async () => first, onLeave: left })
    const last = vi.fn(async (): Promise<LeaveDecision> => false)
    await expect(guards.confirm(last)).resolves.toBe(false)
    expect(last).not.toHaveBeenCalled()
    first = true
    await expect(guards.confirm(last)).resolves.toBe(false)
    expect(last).toHaveBeenCalledOnce(); expect(left).not.toHaveBeenCalled()
    last.mockResolvedValue({ blocked: '저장 중' })
    await expect(guards.confirm(last)).resolves.toEqual({ blocked: '저장 중' })
    last.mockResolvedValue(true)
    await expect(guards.confirm(last)).resolves.toBe(true)
    expect(left).toHaveBeenCalledOnce()
  })

  it('unsaved는 등록된 확인 중 하나라도 반영 안 된 편집이 있으면 true이고, 등록·해제·changed를 구독자에게 알린다', () => {
    const guards = createLeaveGuards()
    const listener = vi.fn()
    const off = guards.subscribe(listener)
    let dirty = false
    const registration = guards.register({ ask: async () => true, unsaved: () => dirty })
    guards.register({ ask: async () => true })
    expect(listener).toHaveBeenCalledTimes(2)
    expect(guards.unsaved()).toBe(false)
    dirty = true; registration.changed()
    expect(listener).toHaveBeenCalledTimes(3)
    expect(guards.unsaved()).toBe(true)
    registration()
    expect(listener).toHaveBeenCalledTimes(4)
    expect(guards.unsaved()).toBe(false)
    registration()
    expect(listener).toHaveBeenCalledTimes(4)
    off(); guards.register({ ask: async () => true })
    expect(listener).toHaveBeenCalledTimes(4)
  })

  it('confirm은 이유(navigate·close)를 각 확인과 last에 넘긴다', async () => {
    const guards = createLeaveGuards()
    const ask = vi.fn(async (): Promise<LeaveDecision> => true)
    const last = vi.fn(async (): Promise<LeaveDecision> => true)
    guards.register({ ask })
    await guards.confirm(last)
    await guards.confirm(last, 'close')
    expect(ask.mock.calls).toEqual([['navigate'], ['close']])
    expect(last.mock.calls).toEqual([['navigate'], ['close']])
  })

  it('flush는 등록 순서대로 beforeSave를 부르고 안내 문구만 모은다', async () => {
    const guards = createLeaveGuards()
    const order: string[] = []
    guards.register({ ask: async () => true, beforeSave: async () => { order.push('a'); return null } })
    guards.register({ ask: async () => true })
    guards.register({ ask: async () => true, beforeSave: async () => { order.push('b'); return '안내' } })
    await expect(guards.flush()).resolves.toEqual(['안내'])
    expect(order).toEqual(['a', 'b'])
  })

  it('모두 승인했을 때만 onLeave를 부르고, 뒤 확인이 취소하면 앞의 onLeave도 부르지 않는다', async () => {
    const guards = createLeaveGuards()
    const leftA = vi.fn(); const leftB = vi.fn()
    let second: LeaveDecision = false
    guards.register({ ask: async () => true, onLeave: leftA })
    const remove = guards.register({ ask: async () => second, onLeave: leftB })
    await expect(guards.confirm()).resolves.toBe(false)
    expect(leftA).not.toHaveBeenCalled()
    second = { blocked: '막힘' }
    await expect(guards.confirm()).resolves.toEqual({ blocked: '막힘' })
    second = true
    await expect(guards.confirm()).resolves.toBe(true)
    expect(leftA).toHaveBeenCalledOnce(); expect(leftB).toHaveBeenCalledOnce()
    remove()
    await expect(guards.confirm()).resolves.toBe(true)
    expect(leftB).toHaveBeenCalledOnce()
  })
})

describe('T3: 프로젝트 저장·저장 확인·창 상태', () => {
  const container = () => findElement(harness!.tree, (item) => item.type === EditorContainer)
  const register = () => container()!.props.registerLeaveGuard as RegisterLeaveGuard
  const saveDialog = () => findElement(harness!.tree, (item) => item.type === Modal && item.props.title === '저장하지 않은 변경')
  async function editorWithProject(status: ProjectStatus | null, save = vi.fn(async (): Promise<boolean> => true)) {
    mocks.api.createProject.mockResolvedValueOnce({ id: 'first' }).mockResolvedValue({ id: 'second' })
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    command!({ type: 'new' }); await settle()
    let saving = false
    const handle: ProjectHandle = { status: () => status, saving: () => saving, save }
    const unregister = (container()!.props.registerProject as RegisterProject)(handle)
    return { save, handle, unregister, setSaving: (value: boolean) => { saving = value } }
  }
  const dirtyNew: ProjectStatus = { path: null, title: '새 곡', dirty: true }
  const dirtySaved: ProjectStatus = { path: '/docs/곡.booth', title: '곡', dirty: true }

  it('save는 열린 프로젝트를 저장하고 save-as는 다른 이름으로 저장한다(저장 직전 반영은 떠나기 체인의 beforeSave)', async () => {
    const { save } = await editorWithProject(dirtySaved)
    const beforeSave = vi.fn(async () => '타이밍 안내')
    register()({ ask: async () => true, beforeSave })
    command!({ type: 'save' }); await settle()
    expect(save).toHaveBeenLastCalledWith({ as: false, prepare: expect.any(Function) })
    command!({ type: 'save-as' }); await settle()
    expect(save).toHaveBeenLastCalledWith({ as: true, prepare: expect.any(Function) })
    const prepare = (save.mock.calls[0] as unknown as [{ prepare: () => Promise<string[]> }])[0].prepare
    await expect(prepare()).resolves.toEqual(['타이밍 안내'])
  })

  it('편집기의 저장 버튼은 메뉴의 저장과 같은 경로로 저장한다', async () => {
    const { save } = await editorWithProject(dirtySaved)
    register()({ ask: async () => true, beforeSave: async () => '타이밍 안내' })
    ;(container()!.props.onSaveProject as () => void)(); await settle()
    expect(save).toHaveBeenLastCalledWith({ as: false, prepare: expect.any(Function) })
    const prepare = (save.mock.calls[0] as unknown as [{ prepare: () => Promise<string[]> }])[0].prepare
    await expect(prepare()).resolves.toEqual(['타이밍 안내'])
  })

  it.each([
    ['close', { type: 'close' }, undefined],
    ['new', { type: 'new' }, 'second'],
    ['open-path', { type: 'open-path', path: '/finder/b.booth' }, 'opened']
  ] as const)('%s: 저장 안 된 변경이면 묻고, 저장을 고르면 저장한 뒤 떠난다', async (_, value, expected) => {
    const { save } = await editorWithProject(dirtyNew)
    command!(value); await settle()
    expect(saveDialog()?.props.open).toBe(true)
    expect(editorId()).toBe('first')
    choose('저장하지 않은 변경', '저장'); await settle()
    expect(save).toHaveBeenCalledWith({ prepare: expect.any(Function) })
    expect(editorId()).toBe(expected)
  })

  it.each([
    ['close', { type: 'close' }, undefined],
    ['new', { type: 'new' }, 'second'],
    ['open-path', { type: 'open-path', path: '/finder/b.booth' }, 'opened']
  ] as const)('%s: 저장 안 함이면 저장하지 않고 떠나고, 취소면 머문다', async (_, value, expected) => {
    const { save } = await editorWithProject(dirtySaved)
    command!(value); await settle()
    choose('저장하지 않은 변경', '취소'); await settle()
    expect(editorId()).toBe('first')
    command!(value); await settle()
    choose('저장하지 않은 변경', '저장 안 함'); await settle()
    expect(save).not.toHaveBeenCalled()
    expect(editorId()).toBe(expected)
  })

  it.each([['확인', true], ['저장 손잡이', false]] as const)('dirty 편집기에서 다른 파일을 여는 중 온 열기 요청은 이전 편집기의 등록 해제가 모두 끝난 뒤 열고, 이전 편집기의 확인·저장 질문을 다시 묻지 않는다(%s 먼저 해제)', async (_, guardFirst) => {
    const { unregister } = await editorWithProject(dirtySaved)
    const ask = vi.fn(async (): Promise<LeaveDecision> => true)
    const unregisterGuard = register()({ ask })
    let finish!: (value: typeof opened) => void
    mocks.api.openProject.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve })).mockResolvedValue({ song: { id: 'c' }, recovered: false, restored: false })
    command!({ type: 'open-path', path: '/finder/b.booth' }); await settle()
    choose('저장하지 않은 변경', '저장 안 함'); await settle()
    command!({ type: 'open-path', path: '/finder/c.booth' }); await settle()
    finish({ song: { id: 'b' }, recovered: false, restored: false }); await settle(); await settle()
    expect(editorId()).toBe('b')
    expect(ask).toHaveBeenCalledOnce()
    expect(saveDialog()?.props.open).not.toBe(true)
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/b.booth'])
    ;(guardFirst ? unregisterGuard : unregister)(); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/b.booth'])
    ;(guardFirst ? unregister : unregisterGuard)(); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/b.booth', '/finder/c.booth'])
    expect(editorId()).toBe('c')
    expect(ask).toHaveBeenCalledOnce()
    expect(saveDialog()?.props.open).not.toBe(true)
  })

  it('편집기의 시작 화면 돌아가기와 메뉴 open(대화상자)도 저장을 묻는다', async () => {
    const { save } = await editorWithProject(dirtySaved)
    ;(container()!.props.onBack as () => void)(); await settle()
    expect(saveDialog()?.props.open).toBe(true)
    choose('저장하지 않은 변경', '취소'); await settle()
    command!({ type: 'open' }); await settle()
    expect(saveDialog()?.props.open).toBe(true)
    choose('저장하지 않은 변경', '저장'); await settle()
    expect(save).toHaveBeenCalledOnce()
    expect(editorId()).toBe('opened')
  })

  it('저장이 실패하거나 대화상자를 취소하면(save false) 떠나지 않는다', async () => {
    const { save } = await editorWithProject(dirtyNew, vi.fn(async () => false))
    command!({ type: 'close' }); await settle()
    choose('저장하지 않은 변경', '저장'); await settle()
    expect(save).toHaveBeenCalledOnce()
    expect(editorId()).toBe('first')
  })

  it('저장 안 된 변경이 없거나 프로젝트를 아직 불러오지 못했으면 묻지 않는다', async () => {
    const { unregister } = await editorWithProject({ path: '/docs/곡.booth', title: '곡', dirty: false })
    command!({ type: 'close' }); await settle()
    expect(saveDialog()?.props.open ?? false).toBe(false)
    expect(editorId()).toBeUndefined()
    command!({ type: 'new' }); await settle()
    unregister()
    command!({ type: 'close' }); await settle()
    expect(editorId()).toBeUndefined()
  })

  it('프로젝트를 저장하는 중이면 떠나기를 이유와 함께 막는다', async () => {
    const { setSaving } = await editorWithProject(dirtySaved)
    setSaving(true)
    command!({ type: 'close' }); await settle()
    expect(notice).toHaveBeenCalledWith(expect.stringContaining('프로젝트를 저장하는 중'))
    expect(saveDialog()?.props.open ?? false).toBe(false)
    expect(editorId()).toBe('first')
  })

  it('프로젝트를 저장하는 중이면 편집기·만들기 확인을 묻기 전에 먼저 막는다', async () => {
    const { setSaving } = await editorWithProject(dirtySaved)
    const ask = vi.fn(async (): Promise<LeaveDecision> => true)
    register()({ ask })
    setSaving(true)
    command!({ type: 'close-request', reason: 'close' }); await settle()
    expect(ask).not.toHaveBeenCalled()
    expect(notice).toHaveBeenCalledWith('프로젝트를 저장하는 중이라 지금은 이동할 수 없어요. 저장이 끝난 뒤 다시 시도해 주세요.')
    expect(bridge.proceedClose).not.toHaveBeenCalled()
  })

  it('저장 안 한 타이밍·가사 확인을 먼저 묻고, 모두 승인한 뒤에만 프로젝트 저장을 묻는다', async () => {
    const { save } = await editorWithProject(dirtySaved)
    let answer!: (value: LeaveDecision) => void
    const onLeave = vi.fn()
    register()({ ask: () => new Promise((resolve) => { answer = resolve }), onLeave })
    command!({ type: 'close' }); await settle()
    expect(saveDialog()?.props.open ?? false).toBe(false)
    answer(false); await settle()
    expect(saveDialog()?.props.open ?? false).toBe(false)
    expect(editorId()).toBe('first')
    command!({ type: 'close' }); await settle()
    answer(true); await settle()
    expect(saveDialog()?.props.open).toBe(true)
    expect(onLeave).not.toHaveBeenCalled()
    choose('저장하지 않은 변경', '저장'); await settle()
    expect(save).toHaveBeenCalledOnce()
    expect(onLeave).toHaveBeenCalledOnce()
    expect(editorId()).toBeUndefined()
  })

  it('close-request: 저장하면 저장 후 닫기를 진행하고, 저장 안 함도 진행, 취소·저장 실패면 cancelClose', async () => {
    const order: string[] = []
    const save = vi.fn(async () => { order.push('save'); return true })
    bridge.proceedClose.mockImplementation(async () => { order.push('proceed') })
    await editorWithProject(dirtySaved, save)
    command!({ type: 'close-request', reason: 'close' }); await settle()
    expect(saveDialog()?.props.open).toBe(true)
    choose('저장하지 않은 변경', '저장'); await settle()
    expect(order).toEqual(['save', 'proceed'])
    expect(bridge.cancelClose).not.toHaveBeenCalled()
    command!({ type: 'close-request', reason: 'quit' }); await settle()
    choose('저장하지 않은 변경', '취소'); await settle()
    expect(bridge.cancelClose).toHaveBeenCalledOnce()
    expect(bridge.proceedClose).toHaveBeenCalledOnce()
    command!({ type: 'close-request', reason: 'close' }); await settle()
    choose('저장하지 않은 변경', '저장 안 함'); await settle()
    expect(bridge.proceedClose).toHaveBeenCalledTimes(2)
    save.mockResolvedValueOnce(false)
    command!({ type: 'close-request', reason: 'close' }); await settle()
    choose('저장하지 않은 변경', '저장'); await settle()
    expect(bridge.cancelClose).toHaveBeenCalledTimes(2)
    expect(bridge.proceedClose).toHaveBeenCalledTimes(2)
    bridge.proceedClose.mockReset(); bridge.proceedClose.mockImplementation(async () => {})
  })

  it('close-request는 이미 떠나기 확인 중이면 겹쳐 묻지 않고 메인의 닫기 대기를 남기며, 그 확인이 끝나면 대기를 비운다', async () => {
    await editorWithProject(dirtySaved)
    command!({ type: 'close' }); await settle()
    command!({ type: 'close-request', reason: 'close' }); await settle()
    tickIntervals(); await settle()
    expect(bridge.cancelClose).not.toHaveBeenCalled()
    expect(bridge.proceedClose).not.toHaveBeenCalled()
    choose('저장하지 않은 변경', '취소'); await settle()
    expect(bridge.cancelClose).not.toHaveBeenCalled()
    tickIntervals(); await settle()
    expect(bridge.cancelClose).toHaveBeenCalledOnce()
    expect(intervals.size).toBe(0)
  })

  it('저장 대화상자 중(저장 중) 닫기는 막혀 대기를 남기고, 저장이 끝나면 대기를 비워 다음 닫기는 다시 저장 확인을 묻는다', async () => {
    const { setSaving } = await editorWithProject(dirtySaved)
    setSaving(true)
    command!({ type: 'close-request', reason: 'quit' }); await settle()
    expect(notice).toHaveBeenCalledWith('프로젝트를 저장하는 중이라 지금은 이동할 수 없어요. 저장이 끝난 뒤 다시 시도해 주세요.')
    expect(saveDialog()?.props.open).not.toBe(true)
    tickIntervals(); tickIntervals(); await settle()
    expect(bridge.cancelClose).not.toHaveBeenCalled()
    setSaving(false)
    tickIntervals(); await settle()
    expect(bridge.cancelClose).toHaveBeenCalledOnce()
    expect(intervals.size).toBe(0)
    command!({ type: 'close-request', reason: 'quit' }); await settle()
    expect(saveDialog()?.props.open).toBe(true)
    choose('저장하지 않은 변경', '저장 안 함'); await settle()
    expect(bridge.proceedClose).toHaveBeenCalledOnce()
  })

  it('화면이 막힘(busy)을 알리는 동안 대기를 남기고, 편집기가 내려가(등록 해제) 막힘이 없어지면 대기를 비운다', async () => {
    await editorWithProject(dirtySaved)
    const unregister = register()({ ask: async () => ({ blocked: '음원을 넣는 중' }), busy: () => true })
    command!({ type: 'close-request', reason: 'close' }); await settle()
    tickIntervals(); await settle()
    expect(bridge.cancelClose).not.toHaveBeenCalled()
    unregister()
    tickIntervals(); await settle()
    expect(bridge.cancelClose).toHaveBeenCalledOnce()
  })

  it('편집기의 저장 상태로 창 상태를 맞추고, 편집기가 없으면 null로 맞춘다', async () => {
    await mount()
    expect(bridge.setProjectWindow).toHaveBeenLastCalledWith(null)
    mocks.api.createProject.mockResolvedValue({ id: 'first' })
    command!({ type: 'new' }); await settle()
    ;(container()!.props.onProjectStatus as (status: ProjectStatus | null) => void)(dirtySaved); await settle()
    expect(bridge.setProjectWindow).toHaveBeenLastCalledWith({ ...dirtySaved, unsaved: false })
    command!({ type: 'close' }); await settle()
    expect(bridge.setProjectWindow).toHaveBeenLastCalledWith(null)
  })

  it('다른 프로젝트로 넘어가면 새 편집기가 곡을 불러와 알리기 전까지 이전 프로젝트 상태를 지운다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'first' })
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    command!({ type: 'new' }); await settle()
    ;(container()!.props.onProjectStatus as (status: ProjectStatus | null) => void)({ path: '/docs/a.booth', title: 'A', dirty: false }); await settle()
    expect(bridge.setProjectWindow).toHaveBeenLastCalledWith({ path: '/docs/a.booth', title: 'A', dirty: false, unsaved: false })
    command!({ type: 'open-path', path: '/finder/b.booth' }); await settle()
    expect(editorId()).toBe('opened')
    expect(bridge.setProjectWindow).toHaveBeenLastCalledWith(null)
  })

  it('편집기가 같은 저장 상태를 다시 알리면(재조회) App을 다시 그리지 않고 창 상태도 다시 보내지 않는다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'first' })
    let renders = 0
    harness = new HookHarness(() => { renders += 1; return App() }); await harness.flush(); await reportFolders()
    command!({ type: 'new' }); await settle()
    const report = container()!.props.onProjectStatus as (status: ProjectStatus | null) => void
    report({ path: '/docs/a.booth', title: 'A', dirty: false }); await settle()
    const sent = bridge.setProjectWindow.mock.calls.length
    const rendered = renders
    report({ path: '/docs/a.booth', title: 'A', dirty: false }); await settle()
    expect(renders).toBe(rendered)
    expect(bridge.setProjectWindow).toHaveBeenCalledTimes(sent)
    report({ path: '/docs/a.booth', title: 'A', dirty: true }); await settle()
    expect(bridge.setProjectWindow).toHaveBeenLastCalledWith({ path: '/docs/a.booth', title: 'A', dirty: true, unsaved: false })
  })

  it('프로젝트는 깨끗해도 편집기에 반영 안 된 편집(unsaved)이 있으면 닫기 가로채기용 unsaved를 보내고, close-request에서 그 확인을 닫기 문구로 묻는다', async () => {
    const clean: ProjectStatus = { path: '/docs/곡.booth', title: '곡', dirty: false }
    await editorWithProject(clean)
    ;(container()!.props.onProjectStatus as (status: ProjectStatus | null) => void)(clean); await settle()
    expect(bridge.setProjectWindow).toHaveBeenLastCalledWith({ ...clean, unsaved: false })
    let unsaved = false
    const reasons: string[] = []
    const ask = vi.fn(async (reason: LeaveReason): Promise<LeaveDecision> => { reasons.push(reason); return !unsaved })
    const registration = register()({ ask, unsaved: () => unsaved })
    unsaved = true; registration.changed(); await settle()
    expect(bridge.setProjectWindow).toHaveBeenLastCalledWith({ ...clean, unsaved: true })
    command!({ type: 'close-request', reason: 'quit' }); await settle()
    expect(reasons).toEqual(['close'])
    expect(bridge.cancelClose).toHaveBeenCalledOnce()
    expect(bridge.proceedClose).not.toHaveBeenCalled()
    command!({ type: 'close' }); await settle()
    expect(reasons).toEqual(['close', 'navigate'])
    unsaved = false; registration.changed(); await settle()
    expect(bridge.setProjectWindow).toHaveBeenLastCalledWith({ ...clean, unsaved: false })
    registration()
  })

  it('떠나기 확인 중에는 메뉴 save·save-as를 무시해 확인 창의 저장과 겹치지 않는다', async () => {
    const { save } = await editorWithProject(dirtySaved)
    command!({ type: 'close' }); await settle()
    expect(saveDialog()?.props.open).toBe(true)
    command!({ type: 'save' }); command!({ type: 'save-as' }); await settle()
    expect(save).not.toHaveBeenCalled()
    choose('저장하지 않은 변경', '저장'); await settle()
    expect(save).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledWith({ prepare: expect.any(Function) })
    expect(editorId()).toBeUndefined()
  })

  it('떠나기 확인이 예외로 끝나면 콘솔에 남기고 머물며 원래 화면으로 돌린다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.api.createProject.mockResolvedValue({ id: 'first' })
    await mount()
    command!({ type: 'new' }); await settle()
    register()({ ask: async () => { throw new Error('확인 실패') } })
    ;(findElement(findElement(harness!.tree, (item) => item.type === 'header')!, (item) => item.props.label === '환경 설정')!.props.onClick as () => void)(); await settle()
    command!({ type: 'close' }); await settle()
    expect(log).toHaveBeenCalledWith('[project] 떠나기 확인 실패', expect.any(Error))
    expect(editorId()).toBe('first')
    expect(container()!.props.visible).toBe(false)
    command!({ type: 'new' }); await settle()
    expect(log).toHaveBeenCalledTimes(2)
    log.mockRestore()
  })

  it('열기 대화상자로 고른 경로도 다른 열기가 진행 중이면 대기열에 넣어 끝난 뒤 연다', async () => {
    let pick!: (value: string | null) => void
    bridge.openProjectDialog.mockImplementationOnce(() => new Promise((resolve) => { pick = resolve }))
    let finish!: (value: typeof opened) => void
    mocks.api.openProject.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve })).mockResolvedValue(opened)
    await mount()
    command!({ type: 'open' }); await settle()
    command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
    pick('/docs/b.booth'); await settle()
    expect(mocks.api.openProject).toHaveBeenCalledOnce()
    finish(opened); await settle(); await settle()
    expect(mocks.api.openProject.mock.calls.map((call) => call[0])).toEqual(['/finder/a.booth', '/docs/b.booth'])
  })
})

describe('T4: 이전 곡 옮기기·입력란 반영 대기', () => {
  const container = () => findElement(harness!.tree, (item) => item.type === EditorContainer)
  const register = () => container()!.props.registerLeaveGuard as RegisterLeaveGuard
  const saveDialog = () => findElement(harness!.tree, (item) => item.type === Modal && item.props.title === '저장하지 않은 변경')
  const MIGRATING = '이전 곡을 옮기는 중이라 지금은 할 수 없어요. 옮기기가 끝난 뒤 다시 시도해 주세요.'
  const migrating = (running: boolean) => (start().props.onMigratingChange as (value: boolean) => void)(running)

  it('옮기는 중에는 시작 화면을 떠나는 동작을 막고 안내하며, 열기 요청은 끝난 뒤 연다', async () => {
    mocks.api.openProject.mockResolvedValue(opened)
    await mount()
    migrating(true); await settle()
    expect(start().props.busy).toBe(true)
    command!({ type: 'new' }); await settle()
    expect(mocks.api.createProject).not.toHaveBeenCalled()
    command!({ type: 'close' }); await settle()
    expect(bridge.closeWindow).not.toHaveBeenCalled()
    command!({ type: 'open' }); await settle()
    expect(bridge.openProjectDialog).not.toHaveBeenCalled()
    ;(findElement(harness!.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)({ preventDefault: () => {}, dataTransfer: { files: [{ name: '곡.wav' }] } }); await settle()
    expect(mocks.api.addSong).not.toHaveBeenCalled()
    ;(start().props.onPrepare as () => void)(); await settle()
    expect(findElement(harness!.tree, (item) => item.type === StartScreen)).toBeDefined()
    expect(notice.mock.calls.filter((call) => call[0] === MIGRATING)).toHaveLength(5)
    command!({ type: 'open-path', path: '/finder/a.booth' }); await settle()
    expect(notice).toHaveBeenLastCalledWith('이전 곡을 옮기는 중이에요. 옮기기가 끝나면 파일을 엽니다.')
    expect(mocks.api.openProject).not.toHaveBeenCalled()
    migrating(false); await settle()
    expect(bridge.setMigrating.mock.calls).toEqual([[true], [false]])
    expect(mocks.api.openProject).toHaveBeenCalledWith('/finder/a.booth', {})
    expect(editorId()).toBe('opened')
  })

  it('"나중에"는 이번 실행 동안 기억하고, 이전 곡 열기는 그 곡 id로 편집기를 바로 연다', async () => {
    await mount()
    expect(start().props.legacyDeferred).toBe(false)
    ;(start().props.onDeferLegacy as () => void)(); await settle()
    expect(start().props.legacyDeferred).toBe(true)
    ;(start().props.onOpenSong as (id: string) => void)('legacy-1'); await settle()
    expect(editorId()).toBe('legacy-1')
    expect(mocks.api.openProject).not.toHaveBeenCalled()
    command!({ type: 'close' }); await settle()
    expect(editorId()).toBeUndefined()
    expect(start().props.legacyDeferred).toBe(true)
  })

  it('떠나기는 입력란 쓰기(settle)가 끝난 뒤 묻고, 그 사이 바뀐 저장 상태를 보며, 저장 확인의 "저장"도 쓰기를 기다린다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'first' })
    await mount()
    command!({ type: 'new' }); await settle()
    let status: ProjectStatus = { path: '/docs/곡.booth', title: '곡', dirty: false }
    const save = vi.fn(async (): Promise<boolean> => true)
    ;(container()!.props.registerProject as RegisterProject)({ status: () => status, saving: () => false, save })
    let finish!: () => void
    const settleWrites = vi.fn(() => new Promise<string | null>((resolve) => { finish = () => { status = { ...status, dirty: true }; resolve(null) } }))
    const ask = vi.fn(async (): Promise<LeaveDecision> => true)
    register()({ ask, settle: settleWrites })
    command!({ type: 'close' }); await settle()
    expect(settleWrites).toHaveBeenCalledOnce()
    expect(ask).not.toHaveBeenCalled()
    expect(saveDialog()?.props.open).not.toBe(true)
    finish(); await settle()
    expect(ask).toHaveBeenCalledOnce()
    expect(saveDialog()?.props.open).toBe(true)
    choose('저장하지 않은 변경', '저장'); await settle()
    expect(editorId()).toBeUndefined()
    const prepare = (save.mock.calls[0] as unknown as [{ prepare: () => Promise<string[]> }])[0].prepare
    settleWrites.mockResolvedValueOnce('제목 안내')
    await expect(prepare()).resolves.toEqual(['제목 안내'])
    expect(settleWrites).toHaveBeenCalledTimes(2)
  })

  it('입력란 반영이 실패하면 떠나기를 막고 안내하며, 창 닫기면 진행 중인 막힘이 없으므로 대기를 바로 비운다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'first' })
    await mount()
    command!({ type: 'new' }); await settle()
    const ask = vi.fn(async (): Promise<LeaveDecision> => true)
    register()({ ask, settle: async () => '제목·가수·화면 설정 수정을 저장하지 못했어요.' })
    command!({ type: 'close-request', reason: 'close' }); await settle()
    expect(ask).not.toHaveBeenCalled()
    expect(notice).toHaveBeenCalledWith('제목·가수·화면 설정 수정을 저장하지 못했어요. 입력란을 확인한 뒤 다시 시도해 주세요.')
    expect(bridge.cancelClose).toHaveBeenCalledOnce()
    expect(intervals.size).toBe(0)
    expect(bridge.proceedClose).not.toHaveBeenCalled()
    command!({ type: 'close' }); await settle()
    expect(editorId()).toBe('first')
  })
})

describe('처리 엔진 상태: 오류일 때만 알린다', () => {
  async function render(): Promise<HookHarness> {
    harness = new HookHarness(() => EngineStatus({ canRebuild: false })); await settle()
    return harness
  }
  it('준비되면 "처리 엔진 준비됨 · 버전" 라벨 없이 아무것도 보이지 않는다', async () => {
    mocks.api.health = vi.fn(async () => ({ ok: true, version: '0.1.0' }))
    await render()
    expect(mocks.api.health).toHaveBeenCalledOnce()
    expect(harness!.tree).toBeNull()
  })
  it('연결 확인이 실패하거나 처리 엔진이 멈추면 오류로 알린다', async () => {
    mocks.api.health = vi.fn(async () => { throw new ApiError(500, '연결 실패') })
    await render()
    expect((harness!.tree as Element).props.role).toBe('alert')
    expect((harness!.tree as Element).props.children).toBe('연결 실패')
    harness!.unmount()
    mocks.sidecar = { status: 'failed', message: '시작하지 못했습니다.', stderrTail: [] }
    await render()
    const alert = findElement(harness!.tree, (item) => item.props.role === 'alert')
    expect(JSON.stringify(alert?.props.children)).toContain('시작하지 못했습니다.')
    expect(findElement(harness!.tree, (item) => item.type === IconAction && item.props.label === '다시 시작')).toBeDefined()
  })
  it('오류 기록은 접고 펴지 않고 늘 보이되, 화면 읽기 알림에는 넣지 않는다', async () => {
    mocks.sidecar = { status: 'exited', code: 1, signal: null, stderrTail: Array.from({ length: 14 }, (_, index) => `줄 ${index + 1}`) }
    await render()
    expect(findElement(harness!.tree, (item) => item.type === 'details' || item.type === 'summary')).toBeUndefined()
    const log = findElement(harness!.tree, (item) => item.type === 'pre')
    expect(log?.props.children).toBe(Array.from({ length: 12 }, (_, index) => `줄 ${index + 3}`).join('\n'))
    const alert = findElement(harness!.tree, (item) => item.props.role === 'alert')
    expect(findElement(alert?.props.children as ReactNode, (item) => item.type === 'pre')).toBeUndefined()
  })
})

describe('창 배치 알리기', () => {
  it('폴더 설정을 읽는 동안은 스플래시, 시작 화면, 프로젝트를 열면 편집 창, 닫으면 곧바로 시작 화면 크기를 알린다', async () => {
    mocks.api.createProject.mockResolvedValue({ id: 'empty' })
    await mount()
    command!({ type: 'new' }); await settle()
    expect(editorId()).toBe('empty')
    command!({ type: 'close' }); await settle()
    expect(bridge.setWindowLayout.mock.calls.map(([layout]) => layout)).toEqual(['splash', 'start', 'editor', 'start'])
  })
})
