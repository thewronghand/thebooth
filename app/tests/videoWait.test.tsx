import { Button, Modal, Tooltip } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ProjectCommand } from '@shared/ipc'
import { findElement, HookHarness, type Element } from './hookHarness'
import { songOf } from './fixtures'

const mocks = vi.hoisted(() => ({
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ffmpeg: { waiting: false, phase: { kind: 'idle' } as Record<string, unknown>, resume: (() => {}) as () => void }
}))
vi.mock('react', async (original) => { const harness = await import('./hookHarness'); return { ...await original<typeof import('react')>(), ...harness, useMemo: (factory: () => unknown, deps: unknown[]) => harness.useCallback(factory, deps)() } })
vi.mock('@/lib/sidecarContext', async () => (await import('./sidecarMock')).sidecarMock(() => ({ status: 'ready', baseUrl: 'http://localhost', token: 'token' })))
vi.mock('@/lib/runtimeContext', () => ({ useRuntime: () => ({ status: 'ready', variant: 'development' }) }))
vi.mock('@/features/onboarding/useModelPulls', () => ({ useFfmpegProgress: () => mocks.ffmpeg }))
vi.mock('@/components/notice', () => ({ showNotice: () => {} }))
vi.mock('@/lib/api', async (original) => ({ ...await original<typeof import('@/lib/api')>(), createApi: () => mocks.api }))
import App from '@/App'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { SourceEmpty } from '@/features/editor/SourceEmpty'
import { VideoWaitPanel } from '@/features/onboarding/VideoWaitPanel'
import { videoWaits } from '@/features/onboarding/videoWaits'
import { StartScreen, type FolderGate } from '@/features/start/StartScreen'
import { ApiError, type Api, type Song } from '@/lib/api'

let command: ((value: ProjectCommand) => void) | undefined
const bridge = {
  onProjectCommand: (callback: (value: ProjectCommand) => void) => { command = callback; return () => {} },
  projectReady: async () => {}, setWindowLayout: async () => {}, addRecentProject: async () => {}, setProjectWindow: async () => {}, setMigrating: async () => {},
  openFile: vi.fn(async (): Promise<string | null> => '/music/다시 고른.mov'),
  pathForFile: (file: { name: string }) => `/drop/${file.name}`
}
const views: HookHarness[] = []
const resume = vi.fn()
beforeEach(() => {
  resume.mockClear()
  mocks.ffmpeg = { waiting: true, phase: { kind: 'running', progress: 0.4 }, resume }
  mocks.api = { createProject: vi.fn(async () => ({ id: 'empty' })), addSong: vi.fn(async () => ({ id: 'added' })), openProject: vi.fn(async () => ({ song: { id: 'opened' }, recovered: false, restored: false })) }
  vi.stubGlobal('window', { thebooth: bridge, addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => { for (const view of views.splice(0)) view.unmount(); vi.unstubAllGlobals() })

function mount(render: () => ReactNode): HookHarness { const view = new HookHarness(render); views.push(view); return view }
async function settle(): Promise<void> { for (let turn = 0; turn < 5; turn += 1) for (const view of views) { view.rerender(); await view.flush() } }
async function pull(phase: Record<string, unknown>, unfinished = false): Promise<void> { mocks.ffmpeg = { waiting: unfinished || phase.kind === 'running' || phase.kind === 'waiting', phase, resume }; await settle() }
const dropEvent = (name: string) => ({ preventDefault: () => {}, stopPropagation: () => {}, dataTransfer: { files: [{ name }] } })

async function startApp() {
  const app = mount(() => App())
  await settle()
  const start = () => findElement(app.tree, (item) => item.type === StartScreen)
  ;(start()!.props.onFolderSetupChange as (gate: FolderGate) => void)(false); await settle()
  return {
    start,
    panel: () => findElement((start()?.props.videoWait ?? app.tree) as ReactNode, (item) => item.type === VideoWaitPanel),
    editor: () => findElement(app.tree, (item) => item.type === EditorContainer)?.props.id,
    drop: async (name: string) => { (findElement(app.tree, (item) => item.type === 'main')!.props.onDrop as (event: object) => void)(dropEvent(name)); await settle() },
    open: async (path: string) => { (start()!.props.onOpenPath as (path: string) => void)(path); await settle() }
  }
}
const press = async (panel: Element | undefined, name: 'onCancel' | 'onResume' | 'onWithoutVideo') => { (panel!.props[name] as () => void)(); await settle() }
const deferred = (name: string) => new ApiError(409, 'ffmpeg 없음', [], { error: 'ffmpeg 없음', code: 'video_deferred', name })

it.each(['노래.mp4', '노래.WEBM', '노래.mov'])('ffmpeg를 받는 중에 놓은 %s는 화면을 막지 않고 기다렸다가 설치되면 한 번 넣는다', async (name) => {
  const app = await startApp()
  await app.drop(name)
  expect(mocks.api.addSong).not.toHaveBeenCalled()
  expect(app.panel()?.props).toMatchObject({ name, phase: { kind: 'running', progress: 0.4 } })
  expect(app.start()!.props.busy).toBe(false)
  await pull({ kind: 'done' })
  expect(mocks.api.addSong.mock.calls).toEqual([[`/drop/${name}`, '노래']])
  expect(app.editor()).toBe('added')
})

it('음원 파일은 기다리지 않는다', async () => {
  const app = await startApp(); await app.drop('노래.mp3')
  expect(mocks.api.addSong).toHaveBeenCalledWith('/drop/노래.mp3', '노래')
})

it.each([{ kind: 'idle' }, { kind: 'failed', message: '실패' }, { kind: 'done' }])('ffmpeg를 받지 않기로 했으면($kind) 영상도 바로 넣는다', async (phase) => {
  const app = await startApp(); await pull(phase); await app.drop('노래.mp4')
  expect(mocks.api.addSong).toHaveBeenCalledOnce()
  expect(app.panel()).toBeUndefined()
})

it('그만두면 설치가 끝나도 넣지 않는다', async () => {
  const app = await startApp(); await app.drop('노래.mp4')
  await press(app.panel(), 'onCancel')
  expect(app.panel()).toBeUndefined()
  await pull({ kind: 'done' })
  expect(mocks.api.addSong).not.toHaveBeenCalled()
})

it('기다리는 동안 다른 영상을 고르면 마지막 것만 넣는다', async () => {
  const app = await startApp(); await app.drop('첫째.mp4'); await app.drop('둘째.mov')
  expect(app.panel()?.props.name).toBe('둘째.mov')
  await pull({ kind: 'done' })
  expect(mocks.api.addSong.mock.calls).toEqual([['/drop/둘째.mov', '둘째']])
})

it.each(['음원', '새로 만들기', '프로젝트 열기'])('기다리는 동안 %s를 고르면 기다리던 영상은 넣지 않는다', async (action) => {
  const app = await startApp(); await app.drop('첫째.mp4')
  if (action === '음원') await app.drop('둘째.mp3')
  else if (action === '새로 만들기') { (app.start()!.props.onNew as () => void)(); await settle() }
  else await app.open('/docs/a.booth')
  await pull({ kind: 'done' })
  expect(mocks.api.addSong.mock.calls.filter(([path]) => path === '/drop/첫째.mp4')).toEqual([])
  expect(app.editor()).toBeDefined()
})

it.each(['음원', '새로 만들기', '프로젝트 열기'])('나중에 고른 %s가 실패해도 먼저 기다리던 영상으로 되돌아가지 않는다', async (action) => {
  for (const name of ['addSong', 'createProject', 'openProject']) mocks.api[name].mockRejectedValue(new ApiError(400, '실패'))
  const app = await startApp(); await app.drop('첫째.mp4')
  if (action === '음원') await app.drop('둘째.mp3')
  else if (action === '새로 만들기') { (app.start()!.props.onNew as () => void)(); await settle() }
  else await app.open('/docs/a.booth')
  expect(app.panel()).toBeUndefined()
  await pull({ kind: 'done' })
  expect(mocks.api.addSong.mock.calls.filter(([path]) => path === '/drop/첫째.mp4')).toEqual([])
})

it('받기가 실패하면 기다림을 남기고, 이어 받아 끝나면 넣는다', async () => {
  const app = await startApp(); await app.drop('노래.mp4')
  await pull({ kind: 'failed', message: '연결 끊김' })
  expect(app.panel()?.props.phase).toEqual({ kind: 'failed', message: '연결 끊김' })
  expect(mocks.api.addSong).not.toHaveBeenCalled()
  await press(app.panel(), 'onResume')
  expect(resume).toHaveBeenCalledOnce()
  await pull({ kind: 'running', progress: 0.5 }); await pull({ kind: 'done' })
  expect(mocks.api.addSong).toHaveBeenCalledOnce()
})

it('영상 원곡을 새로 넣어야 하는 프로젝트는 화면을 막지 않고 기다렸다가, 다시 연결한 파일을 기억해 연다', async () => {
  mocks.api.openProject
    .mockRejectedValueOnce(new ApiError(409, '원곡 없음', [], { code: 'source_missing', source: { original_name: 'a.mov' } }))
    .mockRejectedValueOnce(deferred('다시 고른.mov'))
  const app = await startApp(); await app.open('/docs/a.booth')
  const relink = findElement(views[0].tree, (item) => item.type === Modal && item.props.title === '원곡 파일 다시 연결')!
  ;(findElement(relink.props.footer as ReactNode, (item) => item.props.children === '원곡 파일 고르기')!.props.onClick as () => void)(); await settle()
  expect(mocks.api.openProject).toHaveBeenLastCalledWith('/docs/a.booth', { relink: '/music/다시 고른.mov', defer_video: true })
  expect(app.panel()?.props.name).toBe('다시 고른.mov')
  expect(app.start()!.props.busy).toBe(false)
  await pull({ kind: 'done' })
  expect(mocks.api.openProject).toHaveBeenLastCalledWith('/docs/a.booth', { relink: '/music/다시 고른.mov' })
  expect(app.editor()).toBe('opened')
})

it('프로젝트 열기를 기다리다 그만두면 다시 열지 않는다', async () => {
  mocks.api.openProject.mockRejectedValueOnce(deferred('a.mp4'))
  const app = await startApp(); await app.open('/docs/a.booth')
  await press(app.panel(), 'onCancel'); await pull({ kind: 'done' })
  expect(mocks.api.openProject).toHaveBeenCalledOnce()
})

it('편집기가 열린 채 프로젝트를 열며 기다리면 편집기 화면에 기다림을 보이고, 편집기를 떠나지 않는다', async () => {
  const app = await startApp(); await app.drop('노래.mp3')
  mocks.api.openProject.mockRejectedValueOnce(deferred('a.mp4'))
  command!({ type: 'open-path', path: '/docs/a.booth' }); await settle()
  expect(app.editor()).toBe('added')
  expect(app.panel()?.props.name).toBe('a.mp4')
  await pull({ kind: 'done' })
  expect(app.editor()).toBe('opened')
})

async function sourceEmpty() {
  const setSource = vi.fn<(id: string, path: string) => Promise<Song>>(async () => songOf())
  const onSaved = vi.fn()
  const view = mount(() => SourceEmpty({ api: { setSource } as unknown as Api, song: songOf({ source: null }), visible: true, project: { path: null, title: '', dirty: false }, onBack: () => {}, onSaved }))
  await settle()
  const dialog = () => findElement(view.tree, (item) => item.type === Modal && item.props.title === '음원 넣기')!
  const body = () => { const panel = dialog().props.children as Element; return (panel.props.children as () => ReactNode)() }
  return {
    setSource, onSaved, dialog, panel: () => findElement(body(), (item) => item.type === VideoWaitPanel),
    choose: () => findElement(body(), (item) => item.type === Button)!,
    drop: async (name: string) => { ((view.tree as Element).props.onDrop as (event: object) => void)(dropEvent(name)); await settle() }
  }
}

it('음원 넣기 창에서 고른 영상은 창 안에서 기다리고, 그동안 다른 파일을 고를 수 있으며, 설치되면 마지막 것만 넣는다', async () => {
  const editor = await sourceEmpty()
  await editor.drop('첫째.mp4')
  expect(editor.panel()?.props.name).toBe('첫째.mp4')
  expect(editor.choose().props.disabled).toBe(false)
  ;(editor.choose().props.onClick as () => void)(); await settle()
  expect(editor.panel()?.props.name).toBe('다시 고른.mov')
  expect(editor.setSource).not.toHaveBeenCalled()
  await pull({ kind: 'done' })
  expect(editor.setSource.mock.calls.map(([, path]) => path)).toEqual(['/music/다시 고른.mov'])
  expect(editor.onSaved).toHaveBeenCalledOnce()
})

it.each(['창 닫기', '편집기 떠나기'])('음원 넣기 창에서 기다리다 %s를 하면 설치돼도 넣지 않는다', async (action) => {
  const editor = await sourceEmpty(); await editor.drop('노래.mp4')
  if (action === '창 닫기') { (editor.dialog().props.onClose as () => void)(); await settle() }
  else views.pop()!.unmount()
  expect(videoWaits.get()).toBeNull()
  await pull({ kind: 'done' })
  expect(editor.setSource).not.toHaveBeenCalled()
})

it.each(['노래.mp4', '노래.webm'])('받기가 실패했을 때 영상 없이 넣기를 누르면 %s를 기다리지 않고 한 번 넣는다', async (name) => {
  const app = await startApp(); await app.drop(name)
  await pull({ kind: 'failed', message: '연결 끊김' }, true)
  await press(app.panel(), 'onWithoutVideo')
  expect(mocks.api.addSong.mock.calls).toEqual([[`/drop/${name}`, '노래']])
  expect(app.panel()).toBeUndefined()
  expect(app.editor()).toBe('added')
})

it('영상 없이 넣다 서버가 거절하면 그 오류를 보이고 다시 기다리지 않는다', async () => {
  mocks.api.addSong.mockRejectedValue(new ApiError(400, '이 영상을 읽으려면 ffmpeg가 필요합니다.'))
  const app = await startApp(); await app.drop('노래.mov')
  await pull({ kind: 'failed', message: '연결 끊김' }, true)
  await press(app.panel(), 'onWithoutVideo')
  expect(app.panel()).toBeUndefined()
  expect(findElement(views[0].tree, (item) => item.props.role === 'alert')?.props.children).toBe('이 영상을 읽으려면 ffmpeg가 필요합니다.')
})

it('영상 없이 프로젝트를 열면 고른 것을 기억해 defer_video 없이 연다', async () => {
  mocks.api.openProject
    .mockRejectedValueOnce(new ApiError(409, '원곡 없음', [], { code: 'source_missing', source: { original_name: 'a.mov' } }))
    .mockRejectedValueOnce(deferred('다시 고른.mov'))
  const app = await startApp(); await app.open('/docs/a.booth')
  const relink = findElement(views[0].tree, (item) => item.type === Modal && item.props.title === '원곡 파일 다시 연결')!
  ;(findElement(relink.props.footer as ReactNode, (item) => item.props.children === '원곡 파일 고르기')!.props.onClick as () => void)(); await settle()
  await pull({ kind: 'failed', message: '연결 끊김' }, true)
  await press(app.panel(), 'onWithoutVideo')
  expect(mocks.api.openProject).toHaveBeenCalledTimes(3)
  expect(mocks.api.openProject.mock.calls.at(-1)).toEqual(['/docs/a.booth', { relink: '/music/다시 고른.mov' }])
  expect(app.editor()).toBe('opened')
})

it('음원 넣기 창에서도 영상 없이 넣을 수 있다', async () => {
  const editor = await sourceEmpty(); await editor.drop('노래.mp4')
  await pull({ kind: 'failed', message: '연결 끊김' }, true)
  await press(editor.panel(), 'onWithoutVideo')
  expect(editor.setSource.mock.calls.map(([, path]) => path)).toEqual(['/drop/노래.mp4'])
  expect(editor.panel()).toBeUndefined()
})

it.each([
  [{ kind: 'running', progress: 0.4 }, '영상 처리 도구를 받는 중', false], [{ kind: 'waiting' }, '영상 처리 도구를 기다리는 중', false],
  [{ kind: 'failed', message: '연결 끊김' }, '연결 끊김', true], [{ kind: 'idle' }, '영상 처리 도구 받기가 멈췄습니다.', true]
] as const)('기다림 패널은 %o일 때 "%s"를 보이고, 영상 없이 넣기는 멈췄을 때만 둔다', (phase, message, offered) => {
  const tree = VideoWaitPanel({ name: '노래.mp4', phase, onResume: () => {}, onWithoutVideo: () => {}, onCancel: () => {} })
  expect(findElement(tree, (item) => item.props.children === message)).toBeDefined()
  const tip = findElement(tree, (item) => item.type === Tooltip)
  expect(tip !== undefined).toBe(offered)
  if (offered) {
    expect(tip!.props.content).toBe('소리만 넣어요. 이 프로젝트에서는 나중에도 영상을 쓸 수 없어요')
    expect(findElement(tip!.props.children as ReactNode, (item) => item.type === Button)?.props.children).toBe('영상 없이 넣기')
  }
})

it.each([['노래.MP4', true], ['노래.webm', true], ['노래.mov', false], ['노래.m4v', false], ['노래.mkv', false]] as const)('ffmpeg 없이는 읽지 못하는 영상(%s)에는 영상 없이 넣기를 두지 않는다', (name, offered) => {
  const tree = VideoWaitPanel({ name, phase: { kind: 'failed', message: '연결 끊김' }, onResume: () => {}, onWithoutVideo: () => {}, onCancel: () => {} })
  expect(findElement(tree, (item) => item.props.children === '영상 없이 넣기') !== undefined).toBe(offered)
  expect(findElement(tree, (item) => item.props.children === '이어 받기')).toBeDefined()
})
