import { Button, Modal, Table, type TableColumn } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Api, SongSummary } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))
import { SongList } from '@/features/songs/SongList'
import { ExportSession } from '@/features/songs/ExportSession'
import { IconAction } from '@/features/songs/IconAction'

const ready: SongSummary = { id: 'song', title: '첫 곡', added_at: null, unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null, alignment_issues: { kind: 'alignment', reason: 'partial', message: '', suggestions: [], failed_blocks: [1, 2], resolved_blocks: [1], suspects: [], log_path: null } }
let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })
function element(tree: ReactNode, test: (item: Element) => boolean): Element { const value = findElement(tree, test); if (!value) throw new Error('요소가 없습니다.'); return value }
function click(item: Element): void { (item.props.onClick as () => void)() }
async function mount(songs: SongSummary[], api: Partial<Api> = {}) {
  const onOpen = vi.fn(); const list = { listSongs: async () => songs, ...api } as unknown as Api
  harness = new HookHarness(() => SongList({ api: list, onOpen, onPrepare: () => {} })); await harness.flush()
  const table = () => element(harness!.tree, (item) => item.type === Table)
  const actions = (song: SongSummary) => ((table().props.columns as TableColumn<SongSummary>[]).find((col) => col.key === 'actions')!.accessor!(song))
  return { onOpen, table, actions }
}
it('행은 편집기를 열고 아이콘은 이름·툴팁을 가지며 행 클릭으로 전파되지 않는다', async () => {
  const { onOpen, table, actions } = await mount([ready])
  ;(table().props.onRowClick as (song: SongSummary) => void)(ready); expect(onOpen).toHaveBeenCalledWith('song'); onOpen.mockClear()
  const icon = element(actions(ready), (item) => item.type === IconAction && item.props.icon === 'export')
  expect(icon.props.label).toBe('‘첫 곡’ 내보내기'); expect(icon.props.disabled).toBe(false)
  const iconHarness = new HookHarness(() => IconAction(icon.props as unknown as Parameters<typeof IconAction>[0])); await iconHarness.flush()
  const wrapper = element(iconHarness.tree, (item) => item.type === 'span')
  const stopped = vi.fn(); (wrapper.props.onKeyDown as (event: object) => void)({ key: 'Enter', stopPropagation: stopped }); expect(stopped).toHaveBeenCalledOnce()
  ;(wrapper.props.onKeyDown as (event: object) => void)({ key: 'Escape', stopPropagation: stopped }); expect(stopped).toHaveBeenCalledOnce()
  ;(wrapper.props.onClick as (event: object) => void)({ stopPropagation: stopped })
  const button = element(iconHarness.tree, (item) => item.type === Button); (button.props.onClick as () => void)(); await harness!.flush()
  iconHarness.unmount(); expect(stopped).toHaveBeenCalledTimes(2); expect(onOpen).not.toHaveBeenCalled()
  expect(findElement(harness!.tree, (item) => item.type === ExportSession)).toBeDefined()
})
it('만들기 전과 작업 중의 이유, proxy 예외와 읽을 수 없는 곡을 표시한다', async () => {
  const { actions, table, onOpen } = await mount([ready])
  const make = { ...ready, status: { ...ready.status, separation: 'none' as const } }
  const busy = { ...ready, job: { job_id: 'a', kind: 'make' as const, status: 'running' as const } }
  const proxy = { ...ready, job: { job_id: 'p', kind: 'proxy' as const, status: 'running' as const } }
  const broken = { ...ready, unreadable: true }
  const exportIcon = (song: SongSummary) => element(actions(song), (item) => item.type === IconAction && item.props.icon === 'export')
  expect(exportIcon(make).props.reason).toContain('먼저 만들기')
  expect(exportIcon(busy).props.reason).toContain('만드는 중')
  expect(exportIcon(proxy).props.disabled).toBe(false)
  expect(element(actions(proxy), (item) => item.props.icon === 'trash').props.reason).toContain('미리보기 영상')
  expect(findElement(actions(broken), (item) => item.props.icon === 'export')).toBeUndefined()
  ;(table().props.onRowClick as (song: SongSummary) => void)(broken); expect(onOpen).not.toHaveBeenCalled()
})
it('목록의 삭제 확인 뒤 서버 삭제와 휴지통을 순서대로 호출한다', async () => {
  const order: string[] = []
  vi.stubGlobal('window', { thebooth: { trashSong: async () => { order.push('trash') } } })
  const { actions } = await mount([ready], { deleteSong: async () => { order.push('delete'); return { deleted_path: '/tmp/a' } } })
  click(element(actions(ready), (item) => item.props.icon === 'trash')); await harness!.flush()
  const confirmation = element(harness!.tree, (item) => item.type === Modal)
  expect(confirmation.props.isOpen).toBe(true)
  click(element(confirmation.props.footer as ReactNode, (item) => item.props.children === '삭제')); await harness!.flush(); await harness!.flush()
  expect(order).toEqual(['delete', 'trash'])
})
