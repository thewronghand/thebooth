import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ApiError, type Api, type LegacySong } from '@/lib/api'
import { FOLDER_MISSING, WRITE_BLOCKED_WINDOWS, type FolderCheck, type PrepareFolderResult } from '@shared/writeAccess'
import { WriteHelpView } from '@/components/WriteHelpView'
import type { WriteHelp } from '@/lib/folderCheck'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { LegacySongs } from '@/features/start/LegacySongs'

const first: LegacySong = { id: 'a', title: '첫 곡', artist: '가수 A', added_at: '2026-10-01T00:00:00Z', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null }
const second: LegacySong = { ...first, id: 'b', title: '둘째 곡', artist: null, added_at: null }
const third: LegacySong = { ...first, id: 'c', title: '셋째 곡', artist: '가수 C' }
const bridge = {
  platform: 'win32',
  probeFolder: vi.fn(async (): Promise<FolderCheck> => ({ ok: true })),
  getFolderSettings: vi.fn(async () => ({ appExecutable: 'C:\\Programs\\thebooth\\thebooth.exe' })),
  defaultProjectFolder: vi.fn(async () => '/docs/thebooth'),
  prepareProjectFolder: vi.fn(async (path: string): Promise<PrepareFolderResult> => ({ ok: true, path })),
  openFolder: vi.fn(async (): Promise<string | null> => '/picked'),
  trashSong: vi.fn(async () => {}),
  addRecentProject: vi.fn(async () => {})
}
let harness: HookHarness | undefined
let legacy: LegacySong[]
let api: { legacySongs: ReturnType<typeof vi.fn>; migrateSong: ReturnType<typeof vi.fn>; deleteSong: ReturnType<typeof vi.fn>; probeFolder: ReturnType<typeof vi.fn> }
const props = { busy: false, deferred: false, onDefer: vi.fn(), onOpenSong: vi.fn(), onMigratingChange: vi.fn(), onMigrated: vi.fn() }

beforeEach(() => {
  for (const fn of Object.values(bridge)) if (typeof fn === 'function') fn.mockClear()
  bridge.probeFolder.mockImplementation(async () => ({ ok: true }))
  bridge.defaultProjectFolder.mockImplementation(async () => '/docs/thebooth')
  bridge.prepareProjectFolder.mockImplementation(async (path: string) => ({ ok: true, path }))
  for (const fn of [props.onDefer, props.onOpenSong, props.onMigratingChange, props.onMigrated]) fn.mockClear()
  props.busy = false; props.deferred = false
  legacy = [first, second, third]
  api = {
    legacySongs: vi.fn(async () => legacy),
    migrateSong: vi.fn(async (id: string, directory: string) => { legacy = legacy.filter((song) => song.id !== id); return { path: `${directory}/${id}.booth` } }),
    deleteSong: vi.fn(async (id: string) => { legacy = legacy.filter((song) => song.id !== id); return { deleted_path: `/trash/${id}` } }),
    probeFolder: vi.fn(async () => ({ ok: true, executable: 'C:\\runtime\\python.exe' }))
  }
  vi.stubGlobal('window', { thebooth: bridge })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

async function mount(): Promise<void> {
  harness = new HookHarness(() => LegacySongs({ api: api as unknown as Api, ...props }))
  await settle()
}
async function settle(): Promise<void> { for (let i = 0; i < 4; i += 1) await harness!.flush() }
function text(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  if (typeof node === 'object' && node !== null && 'props' in node) return text((node as Element).props.children as ReactNode)
  return ''
}
function button(label: string, scope: ReactNode = harness!.tree): Element {
  const found = findElement(scope, (item) => item.props.children === label && typeof item.props.onClick === 'function')
  if (!found) throw new Error(`버튼이 없습니다: ${label}`)
  return found
}
function click(label: string, scope?: ReactNode): void { (button(label, scope).props.onClick as () => void)() }
function rows(): Element[] {
  const list = findElement(harness!.tree, (item) => item.type === 'ul' && item.props['aria-label'] === '이전 곡 목록')
  return list ? (list.props.children as Element[]) : []
}
function deleteDialog(): Element {
  const found = findElement(harness!.tree, (item) => item.type === Modal && item.props.title === '곡 삭제')
  if (!found) throw new Error('삭제 확인 창이 없습니다.')
  return found
}

it('이전 곡이 없으면 안내를 보이지 않는다', async () => {
  legacy = []
  await mount()
  expect(text(harness!.tree)).toBe('')
  expect(findElement(harness!.tree, (item) => item.type === 'section')).toBeUndefined()
})

it('이전 곡이 있으면 개수와 기본 저장 위치(문서/thebooth)를 보이고, 위치를 바꿀 수 있다', async () => {
  await mount()
  expect(text(harness!.tree)).toContain('이전 버전의 곡 3개를 프로젝트 파일로 옮길까요?')
  expect(text(harness!.tree)).toContain('/docs/thebooth')
  bridge.openFolder.mockResolvedValueOnce(null)
  click('위치 바꾸기'); await settle()
  expect(text(harness!.tree)).toContain('/docs/thebooth')
  click('위치 바꾸기'); await settle()
  expect(text(harness!.tree)).toContain('/picked')
  click('옮기기'); await settle()
  expect(bridge.prepareProjectFolder).toHaveBeenCalledWith('/picked')
  expect(api.migrateSong).toHaveBeenCalledWith('a', '/picked')
})

it('기본 위치를 알 수 없으면 위치를 고르기 전까지 옮기기를 막는다', async () => {
  bridge.defaultProjectFolder.mockRejectedValueOnce(new Error('없음'))
  await mount()
  expect(text(harness!.tree)).toContain('위치를 골라 주세요')
  expect(button('옮기기').props.disabled).toBe(true)
  click('위치 바꾸기'); await settle()
  expect(button('옮기기').props.disabled).toBe(false)
})

it('옮기기는 폴더를 준비한 뒤 곡을 하나씩 순서대로 옮기고, 진행을 보이며, 실패는 모아 끝에 목록으로 안내하고 새로고침한다', async () => {
  const pending: { id: string; resolve: () => void; reject: (reason: unknown) => void }[] = []
  api.migrateSong.mockImplementation((id: string, directory: string) => new Promise((resolve, reject) => {
    pending.push({ id, resolve: () => { legacy = legacy.filter((song) => song.id !== id); resolve({ path: `${directory}/${id}.booth` }) }, reject })
  }))
  await mount()
  click('옮기기'); await settle()
  expect(bridge.prepareProjectFolder).toHaveBeenCalledWith('/docs/thebooth')
  expect(props.onMigratingChange).toHaveBeenLastCalledWith(true)
  expect(pending.map((item) => item.id)).toEqual(['a'])
  const status = () => text(findElement(harness!.tree, (item) => item.props.role === 'status'))
  expect(status()).toContain('옮기는 중 1/3 · 첫 곡')
  // 옮기는 중에는 버튼이 막히고, 눌러도 다시 시작하지 않는다.
  expect(button('옮기기').props.disabled).toBe(true)
  expect(button('나중에').props.disabled).toBe(true)
  expect(button('위치 바꾸기').props.disabled).toBe(true)
  click('옮기기'); await settle()
  expect(bridge.prepareProjectFolder).toHaveBeenCalledOnce()
  pending[0].resolve(); await settle()
  expect(pending.map((item) => item.id)).toEqual(['a', 'b'])
  expect(status()).toContain('옮기는 중 2/3 · 둘째 곡')
  pending[1].reject(new ApiError(409, '작업이 끝난 뒤에 옮길 수 있습니다.', [], { error: '작업이 끝난 뒤에 옮길 수 있습니다.' })); await settle()
  expect(pending.map((item) => item.id)).toEqual(['a', 'b', 'c'])
  expect(props.onMigrated).not.toHaveBeenCalled()
  pending[2].reject(new ApiError(400, '저장할 폴더가 없습니다.', [], { error: '저장할 폴더가 없습니다.' })); await settle()
  expect(api.legacySongs).toHaveBeenCalledTimes(2)
  expect(props.onMigrated).toHaveBeenCalledOnce()
  expect(props.onMigratingChange).toHaveBeenLastCalledWith(false)
  expect(bridge.addRecentProject).toHaveBeenCalledExactlyOnceWith('/docs/thebooth/a.booth')
  const result = text(findElement(harness!.tree, (item) => item.props.role === 'status'))
  expect(result).toContain('1곡을 프로젝트 파일로 옮겼어요. 2곡은 옮기지 못했어요.')
  const failures = findElement(harness!.tree, (item) => item.type === 'ul' && item.props['aria-label'] === '옮기지 못한 곡')!
  expect(text(failures)).toBe('둘째 곡: 작업이 끝난 뒤에 옮길 수 있습니다.셋째 곡: 저장할 폴더가 없습니다.')
  // 남은 곡으로 안내가 바뀐다.
  expect(text(harness!.tree)).toContain('이전 버전의 곡 2개를')
})

it('모두 옮기면 안내 카드를 접고 결과만 남긴다', async () => {
  await mount()
  click('옮기기'); await settle()
  expect(api.migrateSong.mock.calls.map((call) => call[0])).toEqual(['a', 'b', 'c'])
  expect(text(harness!.tree)).toContain('3곡을 프로젝트 파일로 옮겼어요.')
  expect(text(harness!.tree)).not.toContain('옮길까요?')
})

it('저장 폴더를 준비하지 못하면 옮기지 않고 안내한다', async () => {
  bridge.prepareProjectFolder.mockRejectedValueOnce(new Error('없음'))
  await mount()
  click('옮기기'); await settle()
  expect(api.migrateSong).not.toHaveBeenCalled()
  expect(text(findElement(harness!.tree, (item) => item.props.role === 'alert'))).toContain('저장 위치를 준비하지 못했습니다')
  expect(props.onMigratingChange.mock.calls).toEqual([[true], [false]])
  expect(props.onMigrated).not.toHaveBeenCalled()
})

it('"나중에"는 App에 알리고, 묶음에서는 제목·가수·추가일과 열기·옮기기·삭제를 보인다', async () => {
  await mount()
  click('나중에')
  expect(props.onDefer).toHaveBeenCalledOnce()
  props.deferred = true; harness!.rerender(); await settle()
  expect(text(harness!.tree)).not.toContain('옮길까요?')
  expect(findElement(harness!.tree, (item) => item.type === 'h3')?.props.children).toBe('이전 곡')
  expect(rows()).toHaveLength(3)
  expect(text(rows()[0])).toContain('첫 곡 · 가수 A')
  expect(text(rows()[0])).toContain(`추가한 날짜 ${new Date(first.added_at!).toLocaleDateString('ko-KR')}`)
  expect(text(rows()[1])).toContain('추가한 날짜 —')
  click('열기', rows()[1])
  expect(props.onOpenSong).toHaveBeenCalledWith('b')
  // 한 곡만 옮긴다.
  click('옮기기', rows()[2]); await settle()
  expect(api.migrateSong.mock.calls).toEqual([['c', '/docs/thebooth']])
  expect(rows()).toHaveLength(2)
  // 묶음의 모두 옮기기는 남은 곡을 순서대로 옮긴다.
  click('모두 옮기기'); await settle()
  expect(api.migrateSong.mock.calls.map((call) => call[0])).toEqual(['c', 'a', 'b'])
  expect(rows()).toHaveLength(0)
})

it('묶음의 삭제는 확인을 받고, 취소면 지우지 않고 승인하면 보관함에서 지운 뒤 휴지통으로 보낸다', async () => {
  props.deferred = true
  await mount()
  click('삭제', rows()[0]); await settle()
  expect(deleteDialog().props.isOpen).toBe(true)
  expect(text(deleteDialog().props.children as ReactNode)).toContain('되살리려면 휴지통에서 꺼내야 합니다')
  click('취소', deleteDialog().props.footer as ReactNode); await settle()
  expect(api.deleteSong).not.toHaveBeenCalled()
  expect(rows()).toHaveLength(3)
  click('삭제', rows()[0]); await settle()
  click('삭제', deleteDialog().props.footer as ReactNode); await settle()
  expect(api.deleteSong).toHaveBeenCalledWith('a')
  expect(bridge.trashSong).toHaveBeenCalledWith('a')
  expect(rows()).toHaveLength(2)
  // 휴지통으로 보내지 못하면 안내한다.
  bridge.trashSong.mockRejectedValueOnce(new Error('실패'))
  click('삭제', rows()[0]); await settle()
  click('삭제', deleteDialog().props.footer as ReactNode); await settle()
  expect(text(harness!.tree)).toContain('곡은 목록에서 빠졌지만 휴지통에 보내지 못했습니다.')
})

it('삭제 확인·요청 중에는 열기·옮기기·모두 옮기기·위치 바꾸기를 막고, 끝나면 푼다', async () => {
  props.deferred = true
  let finishDelete!: () => void
  api.deleteSong.mockImplementationOnce((id: string) => new Promise((resolve) => { finishDelete = () => { legacy = legacy.filter((song) => song.id !== id); resolve({ deleted_path: `/trash/${id}` }) } }))
  await mount()
  click('삭제', rows()[0]); await settle()
  const lockedNow = () => {
    for (const label of ['열기', '옮기기', '삭제']) expect(button(label, rows()[1]).props.disabled).toBe(true)
    expect(button('모두 옮기기').props.disabled).toBe(true)
    expect(button('위치 바꾸기').props.disabled).toBe(true)
  }
  lockedNow()
  // 막힌 버튼의 동작을 직접 불러도 옮기지 않는다.
  click('모두 옮기기'); click('옮기기', rows()[1]); await settle()
  expect(api.migrateSong).not.toHaveBeenCalled()
  click('삭제', deleteDialog().props.footer as ReactNode); await settle()
  lockedNow()
  click('모두 옮기기'); await settle()
  expect(api.migrateSong).not.toHaveBeenCalled()
  finishDelete(); await settle()
  expect(rows()).toHaveLength(2)
  expect(button('열기', rows()[0]).props.disabled).toBe(false)
  expect(button('모두 옮기기').props.disabled).toBe(false)
  click('모두 옮기기'); await settle()
  expect(api.migrateSong.mock.calls.map((call) => call[0])).toEqual(['b', 'c'])
})

it('App이 바쁘면(열기·만들기 중) 묶음의 버튼을 막는다', async () => {
  props.deferred = true; props.busy = true
  await mount()
  for (const label of ['열기', '옮기기', '삭제']) expect(button(label, rows()[0]).props.disabled).toBe(true)
  expect(button('모두 옮기기').props.disabled).toBe(true)
  click('모두 옮기기'); await settle()
  expect(api.migrateSong).not.toHaveBeenCalled()
})

const blockedError = () => new ApiError(400, WRITE_BLOCKED_WINDOWS, [], { error: WRITE_BLOCKED_WINDOWS, code: 'write_blocked', executable: 'C:\\runtime\\cpython-3.12\\python.exe' })
function helpElement(): Element | undefined { return findElement(harness!.tree, (item) => item.type === WriteHelpView) }
function alertText(): string {
  const help = helpElement()
  return help ? `${(help.props.help as WriteHelp).message}${text(help.props.children as ReactNode)}` : ''
}

it('위치 바꾸기로 고른 폴더는 메인·사이드카 쓰기 확인을 통과해야 바뀌고, 막히면 안내와 허용할 실행 파일 두 개를 보인다', async () => {
  await mount()
  api.probeFolder.mockRejectedValueOnce(blockedError())
  click('위치 바꾸기'); await settle()
  expect(bridge.probeFolder).toHaveBeenCalledWith('/picked', {})
  expect(api.probeFolder).toHaveBeenCalledWith('/picked')
  expect(text(harness!.tree)).toContain('저장 위치: /docs/thebooth')
  expect(alertText()).toContain(WRITE_BLOCKED_WINDOWS)
  expect((helpElement()!.props.help as WriteHelp).executables).toEqual(['C:\\Programs\\thebooth\\thebooth.exe', 'C:\\runtime\\cpython-3.12\\python.exe'])
  // 메인 쪽이 막히면 사이드카는 묻지 않는다.
  api.probeFolder.mockClear()
  bridge.probeFolder.mockResolvedValueOnce({ ok: false, kind: 'write_blocked', message: WRITE_BLOCKED_WINDOWS })
  click('위치 바꾸기'); await settle()
  expect(api.probeFolder).not.toHaveBeenCalled()
  expect(text(harness!.tree)).toContain('저장 위치: /docs/thebooth')
  // 통과하면 바뀌고 안내가 사라진다.
  click('위치 바꾸기'); await settle()
  expect(text(harness!.tree)).toContain('저장 위치: /picked')
  expect(helpElement()).toBeUndefined()
})

it('옮기다 쓰기 차단(write_blocked)이 나면 남은 곡을 시도하지 않고 멈춘 뒤 안내와 위치 바꾸기를 보인다', async () => {
  api.migrateSong.mockRejectedValueOnce(blockedError())
  await mount()
  click('옮기기'); await settle()
  expect(api.migrateSong.mock.calls.map((call) => call[0])).toEqual(['a'])
  expect(alertText()).toContain(WRITE_BLOCKED_WINDOWS)
  expect(alertText()).toContain('다른 위치를 골라 다시 옮겨 주세요.')
  expect(text(findElement(harness!.tree, (item) => item.props.role === 'status'))).toContain('0곡을 프로젝트 파일로 옮겼어요. 저장 위치에 쓸 수 없어 나머지는 옮기지 않고 멈췄어요.')
  expect(findElement(harness!.tree, (item) => item.type === 'ul' && item.props['aria-label'] === '옮기지 못한 곡')).toBeUndefined()
  expect(props.onMigratingChange).toHaveBeenLastCalledWith(false)
  // 안내 안의 위치 바꾸기로 다른 폴더를 고르면 안내가 사라지고 다시 옮길 수 있다.
  click('위치 바꾸기', helpElement()!.props.children as ReactNode); await settle()
  expect(text(harness!.tree)).toContain('저장 위치: /picked')
  click('옮기기'); await settle()
  expect(api.migrateSong.mock.calls.slice(1).map((call) => call[0])).toEqual(['a', 'b', 'c'])
})

it('둘째 곡 이후의 다른 실패는 지금처럼 모아서 계속하고, 그 뒤 write_blocked가 나면 거기서 멈춘다', async () => {
  api.migrateSong
    .mockRejectedValueOnce(new ApiError(409, '작업이 끝난 뒤에 옮길 수 있습니다.', [], { error: '작업이 끝난 뒤에 옮길 수 있습니다.' }))
    .mockRejectedValueOnce(blockedError())
  await mount()
  click('옮기기'); await settle()
  expect(api.migrateSong.mock.calls.map((call) => call[0])).toEqual(['a', 'b'])
  expect(text(findElement(harness!.tree, (item) => item.type === 'ul' && item.props['aria-label'] === '옮기지 못한 곡'))).toBe('첫 곡: 작업이 끝난 뒤에 옮길 수 있습니다.')
})

it('기본 폴더를 만들다 쓰기 차단으로 실패하면 일반 안내 대신 쓰기 차단 안내를 보인다', async () => {
  bridge.prepareProjectFolder.mockResolvedValueOnce({ ok: false, kind: 'write_blocked', message: WRITE_BLOCKED_WINDOWS })
  await mount()
  click('옮기기'); await settle()
  expect(api.migrateSong).not.toHaveBeenCalled()
  expect(alertText()).toContain(WRITE_BLOCKED_WINDOWS)
  // 메인이 준 kind(write_blocked)로 차단을 알아 허용할 실행 파일(이름만, 파이썬 경로는 모름)을 함께 보인다.
  expect((helpElement()!.props.help as WriteHelp).executables).toEqual(['C:\\Programs\\thebooth\\thebooth.exe', 'python.exe (thebooth 런타임)'])
  expect(text(harness!.tree)).not.toContain('저장 위치를 준비하지 못했습니다')
})

it('기본 폴더가 없다는 결과(missing)는 메인 문구를 위치 바꾸기와 함께 보이고 옮기지 않는다', async () => {
  bridge.prepareProjectFolder.mockResolvedValueOnce({ ok: false, kind: 'missing', message: FOLDER_MISSING })
  await mount()
  click('옮기기'); await settle()
  expect(api.migrateSong).not.toHaveBeenCalled()
  expect(helpElement()!.props.help).toEqual({ message: FOLDER_MISSING, executables: [] })
})
