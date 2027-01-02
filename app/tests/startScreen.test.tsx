import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Api, RecentProject, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

const shared = vi.hoisted(() => ({ session: {} as Record<string, unknown>, seen: undefined as unknown }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))
vi.mock('@/hooks/useJobs', () => ({ useJobs: () => ({}), useJobRestart: () => () => {} }))
vi.mock('@/features/songs/useSongController', () => ({
  useSongController: (_api: unknown, _id: string, onSong?: (song: unknown) => void) => {
    const song = shared.session.song
    if (song !== shared.seen) { shared.seen = song; queueMicrotask(() => onSong?.(song)) }
    return shared.session
  }
}))
import { StartScreen } from '@/features/start/StartScreen'
import { LegacySongs } from '@/features/start/LegacySongs'
import { PhoneSendModal } from '@/features/songs/PhoneSendModal'
import { PhoneAppModal } from '@/features/start/PhoneAppModal'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { MakeModal } from '@/features/editor/MakeModal'
import { createLeaveGuards } from '@/features/editor/leaveGuards'
import type { ProjectHandle } from '@/features/editor/projectSave'
import { Button, Modal, Tooltip, UnstyledButton } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { songOf, songSource } from './fixtures'

const legacyProps = { legacyDeferred: false, onDeferLegacy: vi.fn(), onOpenSong: vi.fn(), onMigratingChange: vi.fn() }
const harnesses: HookHarness[] = []
afterEach(() => { for (const harness of harnesses.splice(0)) harness.unmount(); shared.seen = undefined; vi.unstubAllGlobals() })
const recent: RecentProject[] = [
  { path: '/docs/thebooth/있는 곡.booth', title: '있는 곡', artist: '가수', opened_at: '2026-12-01T00:00:00Z', exists: true },
  { path: '/old/없는 곡.booth', title: '없는 곡', artist: null, opened_at: '2026-11-01T00:00:00Z', exists: false }
]
function text(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  if (typeof node === 'function') return text((node as () => ReactNode)())
  if (typeof node === 'object' && node !== null && 'props' in node) return text((node as Element).props.children as ReactNode)
  return ''
}
function items(tree: ReactNode): Element[] {
  const list = findElement(tree, (item) => item.type === 'ul')
  return list ? (list.props.children as Element[]) : []
}

it('최근 목록을 보이고 없는 파일은 흐리게·열 수 없게 두며 목록에서 뺄 수 있다', async () => {
  const removeRecentProject = vi.fn(async () => [recent[0]])
  const api = { recentProjects: async () => recent, legacySongs: async () => [{}, {}, {}], removeRecentProject } as unknown as Api
  const onOpenPath = vi.fn()
  const harness = new HookHarness(() => StartScreen({ api, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath, onSettings: () => {}, onPrepare: () => {}, ...legacyProps }))
  harnesses.push(harness); await harness.flush(); await harness.flush()
  const [present, missing] = items(harness.tree)
  const title = (row: Element) => findElement(row, (item) => item.type === UnstyledButton)!
  expect(title(present).props.className).not.toContain('opacity-50')
  expect(title(missing).props.className).toContain('opacity-50')
  expect(missing.props.className).not.toContain('opacity')
  expect(text(present)).toContain('있는 곡')
  expect(text(present)).toContain('/docs/thebooth')
  expect(text(missing)).toContain('파일을 찾을 수 없습니다')
  const tip = (row: Element) => findElement(row, (item) => item.type === Tooltip)!
  expect(tip(present).props.delayMs).toBe(500)
  expect(text(tip(present).props.content as ReactNode)).toBe('/docs/thebooth/있는 곡.booth')
  expect(text(tip(missing).props.content as ReactNode)).toBe('/old/없는 곡.booth')
  const open = (row: Element) => findElement(row, (item) => item.type === UnstyledButton)!
  expect(open(missing).props.disabled).toBe(true)
  ;(open(present).props.onClick as () => void)()
  expect(onOpenPath).toHaveBeenCalledWith('/docs/thebooth/있는 곡.booth')
  expect(findElement(present, (item) => item.props.label === '목록에서 빼기')).toBeUndefined()
  ;(findElement(missing, (item) => item.props.label === '목록에서 빼기')!.props.onClick as () => void)()
  await harness.flush(); await harness.flush()
  expect(removeRecentProject).toHaveBeenCalledWith('/old/없는 곡.booth')
  expect(items(harness.tree)).toHaveLength(1)
  const legacy = findElement(harness.tree, (item) => item.type === LegacySongs)!
  expect(legacy.props).toMatchObject({ api, busy: false, deferred: false, onDefer: legacyProps.onDeferLegacy, onOpenSong: legacyProps.onOpenSong, onMigratingChange: legacyProps.onMigratingChange })
  const reloads = vi.fn(async () => recent)
  ;(api as unknown as { recentProjects: typeof reloads }).recentProjects = reloads
  ;(legacy.props.onMigrated as () => void)(); await harness.flush(); await harness.flush()
  expect(reloads).toHaveBeenCalledOnce()
  expect(items(harness.tree)).toHaveLength(2)
})

it('최근 목록이 비면 안내하고 이전 버전 곡이 없으면 개수 자리를 숨긴다', async () => {
  const api = { recentProjects: async () => [], legacySongs: async () => [] } as unknown as Api
  const harness = new HookHarness(() => StartScreen({ api, busy: true, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onSettings: () => {}, onPrepare: () => {}, ...legacyProps }))
  harnesses.push(harness); await harness.flush(); await harness.flush()
  expect(findElement(harness.tree, (item) => item.type === 'p')?.props.children).toBe('아직 연 프로젝트가 없습니다.')
  expect(findElement(harness.tree, (item) => item.props.disabled !== undefined && text(item).includes('새로 만들기'))?.props.disabled).toBe(true)
  expect(findElement(harness.tree, (item) => item.props.disabled !== undefined && text(item).includes('열기…'))?.props.disabled).toBe(true)
})

it('사이드바는 테마색 배너에 흰 마이크·thebooth를 두고, 새로 만들기·열기는 테마색 없는 같은 네모 버튼(흰 바탕·회색 글자·외곽선 없음)이며, 최근 목록 행은 테두리·둥근 모서리 없이 꽉 찬다', async () => {
  const api = { recentProjects: async () => recent, legacySongs: async () => [] } as unknown as Api
  const harness = new HookHarness(() => StartScreen({ api, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onSettings: () => {}, onPrepare: () => {}, ...legacyProps }))
  harnesses.push(harness); await harness.flush(); await harness.flush()
  const [banner, create, open] = findElement(harness.tree, (item) => item.type === 'aside')!.props.children as Element[]
  expect(banner.props.className).toContain('bg-brand-600')
  expect(banner.props.className).toContain('text-white')
  expect(findElement(banner, (item) => item.type === Icon && item.props.name === 'mic')).toBeDefined()
  expect(findElement(banner, (item) => item.type === 'h1')?.props.children).toBe('thebooth')
  expect(findElement(banner, (item) => item.props.label === '환경 설정')?.props.inverse).toBe(true)
  expect(text(create)).toContain('새로 만들기')
  expect(text(open)).toContain('열기…')
  for (const button of [create, open]) {
    expect(button.type).toBe(Button)
    expect(button.props.variant).toBe('secondary')
    expect(button.props.appearance).toBe('outlined')
    expect(button.props.className).toContain('border-transparent')
    expect(button.props.className).toContain('rounded-none')
    expect(button.props.className).toContain('w-full')
  }
  expect({ ...create.props, children: null, onClick: null }).toEqual({ ...open.props, children: null, onClick: null })
  const list = findElement(harness.tree, (item) => item.type === 'ul')!
  expect(String(list.props.className ?? '')).not.toMatch(/\bdivide-|\bspace-[xy]-|\bgap-/)
  for (const row of items(harness.tree)) {
    const classes = `${String(row.props.className)} ${String(findElement(row, (item) => item.type === UnstyledButton)!.props.className)}`
    expect(classes).not.toMatch(/\b(border|rounded|divide)\b|\bborder-|\brounded-|\bm[xy]?-\d/)
  }
})

it('사이드바 톱니바퀴는 환경 설정을 연다', async () => {
  const api = { recentProjects: async () => [], legacySongs: async () => [] } as unknown as Api
  const onSettings = vi.fn()
  const harness = new HookHarness(() => StartScreen({ api, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onSettings, onPrepare: () => {}, ...legacyProps }))
  harnesses.push(harness); await harness.flush(); await harness.flush()
  ;(findElement(harness.tree, (item) => item.props.label === '환경 설정')!.props.onClick as () => void)()
  expect(onSettings).toHaveBeenCalledOnce()
})

const empty: Song = songOf({ id: 'empty', title: '제목 없음', unreadable: false, status: { separation: 'none', notes: 'none', alignment: 'none' }, has_lyrics: false, job: null, background: null, source: null, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' }, has_lyrics_extra: false, export_defaults: null, last_job: null })
function session(song: Song, setSong: (value: Song) => void) {
  return { song, pending: false, jobId: null, jobKind: null, job: { snapshot: null, error: null, lastSequence: 0 }, snapshot: null, error: null, variants: [], setSong, refresh: async () => song, update: async () => song, start: async () => true, cancel: async () => {}, startProxy: async () => true }
}
function shell(content: HookHarness): Element {
  return findElement(content.tree, (item) => item.type === EditorScreen)!
}
function reopen(content: HookHarness): void {
  (shell(content).props.sourceEntry as { onOpen: () => void }).onOpen()
}
async function mountEmpty(api: Partial<Api>, setSong: (value: Song) => void, extra: Partial<Parameters<typeof EditorContainer>[0]> = {}) {
  shared.session = session(empty, setSong)
  const firstMakes = new Set<string>()
  const parent = new HookHarness(() => EditorContainer({ api: api as Api, id: empty.id, visible: true, firstMakes, onBack: () => {}, onPrepare: () => {}, ...extra }))
  harnesses.push(parent); await parent.flush()
  const child = findElement(parent.tree, (item) => typeof item.type === 'function' && item.props.song === empty)!
  const content = new HookHarness(() => (child.type as (props: Record<string, unknown>) => ReactNode)(child.props))
  harnesses.push(content); await content.flush()
  return { parent, content, firstMakes }
}

it('음원 없는 프로젝트는 편집기 틀 위에 음원 넣기 창을 띄우고, 음원을 고르면 넣은 뒤 편집기로 바뀌어 닫을 수 있는 만들기 창을 띄우며, 첫 만들기 전에 내려가면 다시 열 때도 띄운다', async () => {
  const withSource: Song = { ...empty, title: '원곡', source: songSource({ filename: 'source.wav', original_name: '원곡.wav', sha256: 'a', size: 1 }) }
  const setSource = vi.fn(async () => withSource)
  const setSong = vi.fn()
  vi.stubGlobal('window', { thebooth: { openFile: async () => '/music/원곡.wav' } })
  const { parent, content, firstMakes } = await mountEmpty({ setSource }, setSong)
  expect(findElement(parent.tree, (item) => item.type === MakeModal)).toBeUndefined()
  expect(firstMakes.has(empty.id)).toBe(false)
  expect(shell(content).props).toMatchObject({ song: empty, busy: false, project: { path: null, title: '제목 없음', dirty: false }, sourceEntry: { pending: false } })
  expect(findElement(content.tree, (item) => item.type === Modal && item.props.title === '음원 넣기')?.props.open).toBe(true)
  expect(text(content.tree)).toContain('음원 파일을 끌어다 놓거나 선택해 주세요')
  ;(findElement(content.tree, (item) => item.props.children === '파일 선택')!.props.onClick as () => void)()
  await content.flush(); await content.flush()
  expect(setSource).toHaveBeenCalledWith('empty', '/music/원곡.wav')
  expect(setSong).toHaveBeenCalledWith(withSource)
  shared.session = session(withSource, setSong); parent.rerender(); await parent.flush()
  const editor = findElement(parent.tree, (item) => typeof item.type === 'function' && item.props.song === withSource)!
  const next = new HookHarness(() => (editor.type as (props: Record<string, unknown>) => ReactNode)(editor.props))
  await next.flush()
  expect(findElement(next.tree, (item) => item.type === MakeModal)?.props.first).toBe(true)
  next.unmount()
  expect(firstMakes.has(empty.id)).toBe(true)
})

it('음원 넣기 창을 닫으면 편집기 머리의 음원 넣기로 다시 열 수 있고, 창을 닫은 채 편집기에 지원하지 않는 파일을 놓으면 창을 다시 열어 알리며, 음원을 놓으면 넣는다', async () => {
  const setSource = vi.fn(async () => empty)
  vi.stubGlobal('window', { thebooth: { pathForFile: (file: { name: string }) => `/drop/${file.name}` } })
  const { content } = await mountEmpty({ setSource }, () => {})
  const dialog = () => findElement(content.tree, (item) => item.type === Modal && item.props.title === '음원 넣기')!
  expect(dialog().props.dismissible).toBe(true)
  ;(dialog().props.onClose as () => void)(); await content.flush()
  expect(dialog().props.open).toBe(false)
  reopen(content); await content.flush()
  expect(dialog().props.open).toBe(true)
  ;(dialog().props.onClose as () => void)(); await content.flush()
  const editorArea = findElement(content.tree, (item) => typeof item.props.onDrop === 'function')!
  expect(findElement(editorArea, (item) => item.type === EditorScreen)).toBeDefined()
  ;(editorArea.props.onDrop as (value: object) => void)({ preventDefault: vi.fn(), stopPropagation: vi.fn(), dataTransfer: { files: [{ name: 'memo.txt' }] } }); await content.flush()
  expect(dialog().props.open).toBe(true)
  expect(text(findElement(content.tree, (item) => item.props.role === 'alert'))).toBe('지원하는 오디오·영상 파일을 놓아 주세요.')
  ;(dialog().props.onClose as () => void)(); await content.flush()
  ;(editorArea.props.onDrop as (value: object) => void)({ preventDefault: vi.fn(), stopPropagation: vi.fn(), dataTransfer: { files: [{ name: '노래.mp3' }] } }); await content.flush(); await content.flush()
  expect(setSource).toHaveBeenCalledWith('empty', '/drop/노래.mp3')
})

it('편집기가 숨겨져 있으면 음원 넣기 창도 띄우지 않는다', async () => {
  const { content } = await mountEmpty({}, () => {}, { visible: false })
  expect(findElement(content.tree, (item) => item.type === Modal && item.props.title === '음원 넣기')?.props.open).toBe(false)
})

it('음원 넣기 창을 다시 열면 앞서 보인 오류를 지운다', async () => {
  vi.stubGlobal('window', { thebooth: { pathForFile: (file: { name: string }) => `/drop/${file.name}` } })
  const { content } = await mountEmpty({}, () => {})
  const dialog = () => findElement(content.tree, (item) => item.type === Modal && item.props.title === '음원 넣기')!
  ;(dialog().props.onClose as () => void)(); await content.flush()
  const editorArea = findElement(content.tree, (item) => typeof item.props.onDrop === 'function')!
  ;(editorArea.props.onDrop as (value: object) => void)({ preventDefault: vi.fn(), stopPropagation: vi.fn(), dataTransfer: { files: [{ name: 'memo.txt' }] } }); await content.flush()
  expect(findElement(content.tree, (item) => item.props.role === 'alert')).toBeDefined()
  ;(dialog().props.onClose as () => void)(); await content.flush()
  reopen(content); await content.flush()
  expect(dialog().props.open).toBe(true)
  expect(findElement(content.tree, (item) => item.props.role === 'alert')).toBeUndefined()
})

it('빈 상태에 음원을 끌어다 놓으면 넣고, 지원하지 않는 파일이면 안내한다', async () => {
  const setSource = vi.fn(async () => empty)
  vi.stubGlobal('window', { thebooth: { pathForFile: (file: { name: string }) => `/drop/${file.name}` } })
  const { content } = await mountEmpty({ setSource }, () => {})
  const zone = () => findElement(content.tree, (item) => typeof item.props.onDrop === 'function')!
  const event = (name: string) => ({ preventDefault: vi.fn(), stopPropagation: vi.fn(), dataTransfer: { files: [{ name }] } })
  const bad = event('memo.txt')
  ;(zone().props.onDrop as (value: object) => void)(bad); await content.flush()
  expect(bad.stopPropagation).toHaveBeenCalled()
  expect(setSource).not.toHaveBeenCalled()
  expect(findElement(content.tree, (item) => item.props.role === 'alert')).toBeDefined()
  ;(zone().props.onDrop as (value: object) => void)(event('노래.flac')); await content.flush(); await content.flush()
  expect(setSource).toHaveBeenCalledWith('empty', '/drop/노래.flac')
})

it('곡을 불러오면 저장 손잡이를 등록하고 저장 상태를 알리며, 빈 새 프로젝트는 dirty가 아니다', async () => {
  const handles: ProjectHandle[] = []
  const registerProject = vi.fn((handle: ProjectHandle) => { handles.push(handle); return () => {} })
  const onProjectStatus = vi.fn()
  const { parent, content } = await mountEmpty({}, () => {}, { registerProject, onProjectStatus })
  expect(registerProject).toHaveBeenCalledOnce()
  expect(handles[0].status()).toEqual({ path: null, title: '제목 없음', dirty: false })
  expect(onProjectStatus).toHaveBeenLastCalledWith({ path: null, title: '제목 없음', dirty: false })
  expect(shell(content).props.project).toEqual({ path: null, title: '제목 없음', dirty: false })
  const edited: Song = { ...empty, title: '새 곡', source: songSource({ filename: 'source.wav', original_name: '원곡.wav', sha256: 'a', size: 1 }), project_state: { id: 'p', path: '/docs/새 곡.booth', dirty: true } }
  shared.session = session(edited, () => {}); parent.rerender(); await parent.flush()
  expect(onProjectStatus).toHaveBeenLastCalledWith({ path: '/docs/새 곡.booth', title: '새 곡', dirty: true })
  expect(registerProject).toHaveBeenCalledOnce()
})

it('빈 상태에서 음원을 넣는 중에는 메뉴로 떠나는 것도 막는다(버튼이 꺼진 것과 같게)', async () => {
  let finish!: (value: Song) => void
  const setSource = vi.fn(() => new Promise<Song>((resolve) => { finish = resolve }))
  vi.stubGlobal('window', { thebooth: { openFile: async () => '/music/원곡.wav' } })
  const guards = createLeaveGuards()
  const { content } = await mountEmpty({ setSource }, () => {}, { registerLeaveGuard: guards.register })
  await expect(guards.confirm()).resolves.toBe(true)
  ;(findElement(content.tree, (item) => item.props.children === '파일 선택')!.props.onClick as () => void)()
  await content.flush(); await content.flush()
  expect(shell(content).props).toMatchObject({ busy: true, sourceEntry: { pending: true } })
  expect(findElement(content.tree, (item) => item.type === Modal && item.props.title === '음원 넣기')?.props.dismissible).toBe(false)
  await expect(guards.confirm()).resolves.toEqual({ blocked: '음원을 넣는 중이라 지금은 이동할 수 없어요. 끝난 뒤 다시 시도해 주세요.' })
  finish(empty); await content.flush(); await content.flush()
  await expect(guards.confirm()).resolves.toBe(true)
})

it('최근 목록을 불러오지 못하면 오류를 보이고, 다시 불러오기는 마운트와 같은 load로 다시 조회한다', async () => {
  const recentProjects = vi.fn().mockRejectedValueOnce(new Error('연결 실패')).mockResolvedValue(recent)
  const api = { recentProjects, legacySongs: async () => [] } as unknown as Api
  const harness = new HookHarness(() => StartScreen({ api, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onSettings: () => {}, onPrepare: () => {}, ...legacyProps }))
  harnesses.push(harness); await harness.flush(); await harness.flush()
  expect(findElement(harness.tree, (item) => item.props.role === 'alert')).toBeDefined()
  ;(findElement(harness.tree, (item) => item.props.children === '다시 불러오기')!.props.onClick as () => void)()
  await harness.flush(); await harness.flush()
  expect(recentProjects).toHaveBeenCalledTimes(2)
  expect(findElement(harness.tree, (item) => item.props.role === 'alert')).toBeUndefined()
  expect(items(harness.tree)).toHaveLength(2)
})

it('곡을 찾지 못하면 저장 상태를 null로, 불러오면 그 상태를, 언마운트 때는 null을 알린다', async () => {
  const onProjectStatus = vi.fn()
  shared.session = { ...session(empty, () => {}), song: null, error: '곡을 불러오지 못했습니다.' }
  const parent = new HookHarness(() => EditorContainer({ api: {} as Api, id: 'b', visible: true, onBack: () => {}, onPrepare: () => {}, onProjectStatus }))
  harnesses.push(parent); await parent.flush()
  expect(onProjectStatus).toHaveBeenLastCalledWith(null)
  shared.session = session(empty, () => {}); parent.rerender(); await parent.flush()
  expect(onProjectStatus).toHaveBeenLastCalledWith({ path: null, title: '제목 없음', dirty: false })
  parent.unmount()
  expect(onProjectStatus).toHaveBeenLastCalledWith(null)
})

it('저장 손잡이의 상태는 다시 그리기 전에도 컨트롤러의 지금 곡 상세를 읽는다(입력란 쓰기 응답 직후의 떠나기 확인)', async () => {
  let now: Song = empty
  const handles: ProjectHandle[] = []
  shared.session = { ...session(empty, () => {}), current: () => now }
  const parent = new HookHarness(() => EditorContainer({ api: {} as Api, id: empty.id, visible: true, onBack: () => {}, onPrepare: () => {}, registerProject: (handle) => { handles.push(handle); return () => {} } }))
  harnesses.push(parent); await parent.flush()
  now = { ...empty, title: '새 제목', project_state: { id: 'p', path: '/docs/a.booth', dirty: true } }
  expect(handles[0].status()).toEqual({ path: '/docs/a.booth', title: '새 제목', dirty: true })
})

it('저장해 둔 연습 파일을 골라 폰으로 보내기 창을 열고, 고르지 않으면 열지 않는다', async () => {
  const openFile = vi.fn<() => Promise<string | null>>(async () => null)
  vi.stubGlobal('window', { thebooth: { getFolderSettings: async () => null, openFile } })
  const api = { recentProjects: async () => [] } as unknown as Api
  const harness = new HookHarness(() => StartScreen({ ...legacyProps, api, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onSettings: () => {}, onPrepare: () => {} }))
  harnesses.push(harness); await harness.flush(); await new Promise((resolve) => setTimeout(resolve)); await harness.flush()
  const send = async () => {
    const button = findElement(harness.tree, (item) => item.type === Button && text(item) === '폰으로 보내기…')!
    ;(button.props.onClick as () => void)(); await harness.flush()
    return findElement(harness.tree, (item) => item.type === PhoneSendModal)?.props.path
  }
  expect(await send()).toBeNull()
  openFile.mockResolvedValue('/내보내기/종이배.boothplay')
  expect(await send()).toBe('/내보내기/종이배.boothplay')
  expect(openFile).toHaveBeenCalledWith(expect.objectContaining({ filters: [expect.objectContaining({ extensions: ['boothplay'] })] }))
})

it('폰 앱 받기를 누르면 폰 앱 받기 창을 열고, 닫으면 닫는다', async () => {
  vi.stubGlobal('window', { thebooth: { getFolderSettings: async () => null } })
  const api = { recentProjects: async () => [] } as unknown as Api
  const harness = new HookHarness(() => StartScreen({ ...legacyProps, api, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onSettings: () => {}, onPrepare: () => {} }))
  harnesses.push(harness); await harness.flush(); await new Promise((resolve) => setTimeout(resolve)); await harness.flush()
  const modal = () => findElement(harness.tree, (item) => item.type === PhoneAppModal)!
  expect(modal().props.isOpen).toBe(false)
  ;(findElement(harness.tree, (item) => item.type === Button && text(item) === '폰 앱 받기')!.props.onClick as () => void)(); await harness.flush()
  expect(modal().props.isOpen).toBe(true)
  ;(modal().props.onClose as () => void)(); await harness.flush()
  expect(modal().props.isOpen).toBe(false)
})

it('의견 보내기는 오류 정보 없이 폼을 연다', async () => {
  const openFeedback = vi.fn(async () => {})
  vi.stubGlobal('window', { thebooth: { getFolderSettings: async () => null, openFeedback } })
  const api = { recentProjects: async () => [] } as unknown as Api
  const harness = new HookHarness(() => StartScreen({ ...legacyProps, api, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onSettings: () => {}, onPrepare: () => {} }))
  for (let i = 0; i < 6; i += 1) await harness.flush()
  const button = findElement(harness.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes('의견 보내기…'))!
  ;(button.props.onClick as () => void)()
  expect(openFeedback).toHaveBeenCalledWith(false)
  harness.unmount()
})
