import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectCommand } from '@shared/ipc'
import { findElement, HookHarness, type Element } from './hookHarness'

const mocks = vi.hoisted(() => ({
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  sidecar: { status: 'ready', baseUrl: 'http://localhost', token: 'token' } as Record<string, unknown>
}))
vi.mock('react', async (original) => { const harness = await import('./hookHarness'); return { ...await original<typeof import('react')>(), ...harness, useMemo: (factory: () => unknown, deps: unknown[]) => harness.useCallback(factory, deps)() } })
vi.mock('@/lib/sidecarContext', () => ({ useSidecar: () => mocks.sidecar }))
vi.mock('@/lib/runtimeContext', () => ({ useRuntime: () => ({ status: 'ready', variant: 'development' }) }))
vi.mock('@/lib/api', async (original) => ({ ...await original<typeof import('@/lib/api')>(), createApi: () => mocks.api }))
import App from '@/App'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { StartScreen } from '@/features/start/StartScreen'
import { ApiError } from '@/lib/api'

let harness: HookHarness | undefined
let command: ((value: ProjectCommand) => void) | undefined
const bridge = {
  onProjectCommand: vi.fn((callback: (value: ProjectCommand) => void) => { command = callback; return () => {} }),
  projectReady: vi.fn(async () => {}),
  openProjectDialog: vi.fn(async (): Promise<string | null> => '/docs/노래.booth'),
  addRecentProject: vi.fn(async () => {}),
  openFile: vi.fn(async (): Promise<string | null> => '/music/원곡.wav'),
  pathForFile: vi.fn((file: { name: string }) => `/drop/${file.name}`),
  closeWindow: vi.fn(async () => {}),
  proceedClose: vi.fn(async () => {})
}
beforeEach(() => {
  for (const fn of Object.values(bridge)) fn.mockClear()
  mocks.api = { createProject: vi.fn(), addSong: vi.fn(), openProject: vi.fn() }
  mocks.sidecar = { status: 'ready', baseUrl: 'http://localhost', token: 'token' }
  vi.stubGlobal('window', { thebooth: bridge, addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => { harness?.unmount(); harness = undefined; command = undefined; vi.unstubAllGlobals() })

async function mount(): Promise<HookHarness> {
  harness = new HookHarness(() => App()); await harness.flush()
  return harness
}
async function settle(): Promise<void> { for (let i = 0; i < 4; i += 1) await harness!.flush() }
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
    expect(findElement(harness!.tree, (item) => item.type === EditorContainer)?.props.firstMakePending).toBe(false)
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
    expect(dialog('저장하지 않은 작업이 있어요').props.isOpen).toBe(true)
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
    expect(findElement(harness!.tree, (item) => item.type === Modal && item.props.isOpen === true)).toBeUndefined()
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
    expect(dialog('원곡 파일 다시 연결').props.isOpen).toBe(true)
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
    expect(findElement(harness!.tree, (item) => item.type === EditorContainer)?.props.firstMakePending).toBe(true)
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

  it('close-request는 바로 진행하고 save·save-as는 아직 아무것도 하지 않는다', async () => {
    await mount()
    command!({ type: 'close-request', reason: 'close' })
    command!({ type: 'save' }); command!({ type: 'save-as' }); await settle()
    expect(bridge.proceedClose).toHaveBeenCalledOnce()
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
