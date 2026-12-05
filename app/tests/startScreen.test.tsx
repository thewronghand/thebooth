import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Api, RecentProject, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

const shared = vi.hoisted(() => ({ session: {} as Record<string, unknown> }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))
vi.mock('@/features/songs/useSongController', () => ({ useSongController: () => shared.session }))
import { StartScreen } from '@/features/start/StartScreen'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { MakeModal } from '@/features/editor/MakeModal'

const harnesses: HookHarness[] = []
afterEach(() => { for (const harness of harnesses.splice(0)) harness.unmount(); vi.unstubAllGlobals() })
const recent: RecentProject[] = [
  { path: '/docs/thebooth/있는 곡.booth', title: '있는 곡', artist: '가수', opened_at: '2026-12-01T00:00:00Z', exists: true },
  { path: '/old/없는 곡.booth', title: '없는 곡', artist: null, opened_at: '2026-11-01T00:00:00Z', exists: false }
]
function text(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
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
  const harness = new HookHarness(() => StartScreen({ api, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath, onPrepare: () => {} }))
  harnesses.push(harness); await harness.flush(); await harness.flush()
  const [present, missing] = items(harness.tree)
  const title = (row: Element) => findElement(row, (item) => item.type === 'button')!
  expect(title(present).props.className).not.toContain('opacity-50')
  expect(title(missing).props.className).toContain('opacity-50')
  // 행 전체가 아니라 제목만 흐리게 해서 "목록에서 빼기"는 또렷하게 둔다
  expect(missing.props.className).not.toContain('opacity')
  expect(text(present)).toContain('있는 곡')
  expect(text(present)).toContain('/docs/thebooth')
  expect(text(missing)).toContain('파일을 찾을 수 없습니다')
  const open = (row: Element) => findElement(row, (item) => item.type === 'button')!
  expect(open(missing).props.disabled).toBe(true)
  ;(open(present).props.onClick as () => void)()
  expect(onOpenPath).toHaveBeenCalledWith('/docs/thebooth/있는 곡.booth')
  expect(findElement(present, (item) => item.props.children === '목록에서 빼기')).toBeUndefined()
  ;(findElement(missing, (item) => item.props.children === '목록에서 빼기')!.props.onClick as () => void)()
  await harness.flush(); await harness.flush()
  expect(removeRecentProject).toHaveBeenCalledWith('/old/없는 곡.booth')
  expect(items(harness.tree)).toHaveLength(1)
  expect(text(harness.tree)).toContain('이전 버전의 곡 3개')
})

it('최근 목록이 비면 안내하고 이전 버전 곡이 없으면 개수 자리를 숨긴다', async () => {
  const api = { recentProjects: async () => [], legacySongs: async () => [] } as unknown as Api
  const harness = new HookHarness(() => StartScreen({ api, busy: true, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onPrepare: () => {} }))
  harnesses.push(harness); await harness.flush(); await harness.flush()
  expect(text(harness.tree)).toContain('아직 연 프로젝트가 없습니다')
  expect(text(harness.tree)).not.toContain('이전 버전의 곡')
  expect(findElement(harness.tree, (item) => item.props.children === '새로 만들기')?.props.disabled).toBe(true)
  expect(findElement(harness.tree, (item) => item.props.children === '열기…')?.props.disabled).toBe(true)
})

const empty: Song = { id: 'empty', title: '제목 없음', added_at: null, unreadable: false, status: { separation: 'none', notes: 'none', alignment: 'none' }, has_lyrics: false, job: null, background: null, source: null, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' }, has_lyrics_extra: false, export_defaults: null, last_job: null }
function session(song: Song, setSong: (value: Song) => void) {
  return { song, pending: false, jobId: null, jobKind: null, job: { snapshot: null, error: null, lastSequence: 0 }, snapshot: null, error: null, variants: [], setSong, refresh: async () => song, update: async () => song, start: async () => true, cancel: async () => {}, startProxy: async () => true }
}
async function mountEmpty(api: Partial<Api>, setSong: (value: Song) => void) {
  shared.session = session(empty, setSong)
  const onFirstMake = vi.fn()
  const parent = new HookHarness(() => EditorContainer({ api: api as Api, id: empty.id, visible: true, onFirstMake, onBack: () => {}, onPrepare: () => {} }))
  harnesses.push(parent); await parent.flush()
  const child = findElement(parent.tree, (item) => typeof item.type === 'function' && item.props.song === empty)!
  const content = new HookHarness(() => (child.type as (props: Record<string, unknown>) => ReactNode)(child.props))
  harnesses.push(content); await content.flush()
  return { parent, content, onFirstMake }
}

it('음원 없는 프로젝트는 만들기 창·편집기 대신 빈 상태를 보이고, 음원을 고르면 넣은 뒤 편집기로 바뀐다', async () => {
  const withSource: Song = { ...empty, title: '원곡', source: { filename: 'source.wav', original_name: '원곡.wav', sha256: 'a', size: 1 } }
  const setSource = vi.fn(async () => withSource)
  const setSong = vi.fn()
  vi.stubGlobal('window', { thebooth: { openFile: async () => '/music/원곡.wav' } })
  const { parent, content, onFirstMake } = await mountEmpty({ setSource }, setSong)
  expect(findElement(parent.tree, (item) => item.type === MakeModal || item.type === EditorScreen)).toBeUndefined()
  expect(onFirstMake).not.toHaveBeenCalled()
  expect(text(content.tree)).toContain('음원 파일을 끌어다 놓거나 선택해 주세요')
  ;(findElement(content.tree, (item) => item.props.children === '음원 선택')!.props.onClick as () => void)()
  await content.flush(); await content.flush()
  expect(setSource).toHaveBeenCalledWith('empty', '/music/원곡.wav')
  expect(setSong).toHaveBeenCalledWith(withSource)
  shared.session = session(withSource, setSong); parent.rerender(); await parent.flush()
  // 음원이 들어오면 기존 흐름대로 첫 만들기 창을 띄운다.
  const editor = findElement(parent.tree, (item) => typeof item.type === 'function' && item.props.song === withSource)!
  const next = new HookHarness(() => (editor.type as (props: Record<string, unknown>) => ReactNode)(editor.props))
  harnesses.push(next); await next.flush()
  expect(findElement(next.tree, (item) => item.type === MakeModal)?.props.mandatory).toBe(true)
  expect(onFirstMake).toHaveBeenCalled()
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
