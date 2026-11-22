import { afterEach, describe, expect, it, vi } from 'vitest'
import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { Api, SongSummary } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))

import { useConfirm } from '@/components/useConfirm'
import { SongList } from '@/features/songs/SongList'

const message = '이 곡을 삭제할까요? 되살리려면 휴지통에서 꺼내야 합니다.'
const song: SongSummary = {
  id: '20261113-abcdef', title: '읽을 수 없는 곡', added_at: null, unreadable: true,
  status: { separation: 'none', notes: 'none', alignment: 'none' }, has_lyrics: false, job: null
}
let harness: HookHarness | undefined

afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

function dialog(tree: ReactNode): Element {
  const element = findElement(tree, (item) => item.type === Modal)
  if (!element) throw new Error('확인 창이 없습니다.')
  return element
}
function action(tree: ReactNode, name: string): Element {
  const element = findElement(dialog(tree).props.footer as ReactNode, (item) => item.props.children === name && typeof item.props.onClick === 'function')
  if (!element) throw new Error(`확인 창 버튼이 없습니다: ${name}`)
  return element
}
function click(element: Element): void { (element.props.onClick as () => void)() }

function mountConfirm(onConfirmed: () => void, onSettled?: (confirmed: boolean) => void): void {
  harness = new HookHarness(() => {
    const { confirm, dialog: view } = useConfirm()
    return <><button onClick={() => void confirm({ title: '곡 삭제', message, action: '삭제' }).then((accepted) => { onSettled?.(accepted); if (accepted) onConfirmed() })}>열기</button>{view}</>
  })
}
function openConfirm(): void {
  const trigger = findElement(harness!.tree, (item) => item.props.children === '열기')
  if (!trigger) throw new Error('열기 버튼이 없습니다.')
  click(trigger)
}

describe('공용 확인 창', () => {
  it.each([['취소', false], ['삭제', true]] as const)('중복 요청은 즉시 false이고 첫 요청은 %s로 끝난다', async (name, expected) => {
    let request: ReturnType<typeof useConfirm>['confirm'] | undefined
    harness = new HookHarness(() => {
      const confirmation = useConfirm()
      request = confirmation.confirm
      return confirmation.dialog
    })
    await harness.flush()
    const options = { title: '곡 삭제', message, action: '삭제' }
    const first = request!(options)
    const firstSettled = vi.fn()
    void first.then(firstSettled)
    const second = request!(options)
    const secondResult = await Promise.race([second, new Promise<string>((resolve) => setTimeout(() => resolve('대기 중'), 50))])
    expect(secondResult).toBe(false)
    expect(firstSettled).not.toHaveBeenCalled()
    await harness.flush()
    expect(dialog(harness.tree).props.isOpen).toBe(true)
    click(action(harness.tree, name))
    await expect(first).resolves.toBe(expected)
    expect(firstSettled).toHaveBeenCalledOnce()
    expect(firstSettled).toHaveBeenCalledWith(expected)
    await harness.flush()
    expect(dialog(harness.tree).props.isOpen).toBe(false)
  })

  it.each(['onDragOver', 'onDrop'] as const)('열린 창의 %s 이벤트를 부모로 전파하지 않는다', async (eventName) => {
    mountConfirm(vi.fn())
    await harness!.flush()
    openConfirm()
    await harness!.flush()
    const wrapper = findElement(harness!.tree, (item) => item.type === 'div' && Boolean(findElement(item.props.children as ReactNode, (child) => child.type === Modal)))
    expect(wrapper).toBeDefined()
    const preventDefault = vi.fn()
    const stopPropagation = vi.fn()
    const parent = vi.fn()
    const handler = wrapper?.props[eventName] as ((event: object) => void) | undefined
    handler?.({ preventDefault, stopPropagation, dataTransfer: { files: [{ name: 'song.mp3' }] } })
    if (!stopPropagation.mock.calls.length) parent()
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(stopPropagation).toHaveBeenCalledOnce()
    expect(parent).not.toHaveBeenCalled()
    expect(dialog(harness!.tree).props.isOpen).toBe(true)
  })

  it('확인을 선택하면 동작을 한 번 실행하고 중복 요청은 무시한다', async () => {
    const execute = vi.fn()
    mountConfirm(execute)
    await harness!.flush()
    openConfirm(); openConfirm()
    await harness!.flush()
    expect(dialog(harness!.tree).props.isOpen).toBe(true)
    expect(dialog(harness!.tree).props.children).toMatchObject({ props: { children: message } })
    expect(execute).not.toHaveBeenCalled()
    const confirm = action(harness!.tree, '삭제')
    click(confirm); click(confirm)
    await harness!.flush()
    expect(execute).toHaveBeenCalledOnce()
    expect(dialog(harness!.tree).props.isOpen).toBe(false)
  })

  it.each(['취소', '닫기'] as const)('%s 경로에서 동작하지 않고 다시 열 수 있다', async (kind) => {
    const execute = vi.fn()
    mountConfirm(execute)
    await harness!.flush()
    openConfirm()
    await harness!.flush()
    if (kind === '취소') click(action(harness!.tree, '취소'))
    else (dialog(harness!.tree).props.onClose as () => void)()
    await harness!.flush()
    expect(execute).not.toHaveBeenCalled()
    expect(dialog(harness!.tree).props.isOpen).toBe(false)
    openConfirm()
    await harness!.flush()
    expect(dialog(harness!.tree).props.isOpen).toBe(true)
    click(action(harness!.tree, '삭제'))
    await harness!.flush()
    expect(execute).toHaveBeenCalledOnce()
  })

  it('열린 상태에서 언마운트하면 대기 중인 요청을 취소한다', async () => {
    const execute = vi.fn()
    const settled = vi.fn()
    mountConfirm(execute, settled)
    await harness!.flush()
    openConfirm()
    await harness!.flush()
    harness!.unmount()
    await Promise.resolve(); await Promise.resolve()
    expect(execute).not.toHaveBeenCalled()
    expect(settled).toHaveBeenCalledOnce()
    expect(settled).toHaveBeenCalledWith(false)
  })

  it('확인 직후 창을 무효화하거나 언마운트하면 동작하지 않는다', async () => {
    const execute = vi.fn()
    mountConfirm(execute)
    await harness!.flush()
    openConfirm()
    await harness!.flush()
    click(action(harness!.tree, '삭제'))
    ;(dialog(harness!.tree).props.onClose as () => void)()
    await harness!.flush()
    expect(execute).not.toHaveBeenCalled()
    openConfirm()
    await harness!.flush()
    click(action(harness!.tree, '삭제'))
    harness!.unmount()
    await Promise.resolve(); await Promise.resolve()
    expect(execute).not.toHaveBeenCalled()
  })
})

function rowAction(tree: ReactNode, row: SongSummary): Element {
  const table = findElement(tree, (item) => Array.isArray(item.props.columns))
  if (!table) throw new Error('곡 목록이 없습니다.')
  const columns = table.props.columns as { key: string; accessor: (item: SongSummary) => ReactNode }[]
  const element = findElement(columns.find((column) => column.key === 'actions')!.accessor(row), (item) => item.props.label === `‘${row.title}’ 삭제`)
  if (!element) throw new Error('곡 삭제 버튼이 없습니다.')
  return element
}

describe('곡 목록 삭제 확인', () => {
  it('삭제 API가 끝나기 전에는 같은 행을 다시 삭제하지 않는다', async () => {
    let finish!: () => void
    const listSongs = vi.fn().mockResolvedValue([song])
    const deleteSong = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
    const trashSong = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', { thebooth: { trashSong } })
    const api = { listSongs, deleteSong } as unknown as Api
    harness = new HookHarness(() => SongList({ api, onOpen: () => {}, onPrepare: () => {} }))
    await harness.flush()
    click(rowAction(harness.tree, song))
    await harness.flush()
    click(action(harness.tree, '삭제'))
    await harness.flush()
    expect(deleteSong).toHaveBeenCalledOnce()
    click(rowAction(harness.tree, song))
    await harness.flush()
    expect(dialog(harness.tree).props.isOpen).toBe(false)
    expect(deleteSong).toHaveBeenCalledOnce()
    finish()
    await vi.waitFor(() => expect(trashSong).toHaveBeenCalledOnce())
  })

  it('취소하면 지우지 않고 확인하면 해당 곡을 한 번 휴지통에 보낸다', async () => {
    const listSongs = vi.fn().mockResolvedValueOnce([song]).mockResolvedValue([])
    const deleteSong = vi.fn().mockResolvedValue(undefined)
    const trashSong = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', { thebooth: { trashSong } })
    const api = { listSongs, deleteSong } as unknown as Api
    harness = new HookHarness(() => SongList({ api, onOpen: () => {}, onPrepare: () => {} }))
    await harness.flush()
    click(rowAction(harness.tree, song))
    await harness.flush()
    expect(dialog(harness.tree).props.isOpen).toBe(true)
    expect(dialog(harness.tree).props.children).toMatchObject({ props: { children: message } })
    click(action(harness.tree, '취소'))
    await harness.flush()
    expect(deleteSong).not.toHaveBeenCalled()
    expect(trashSong).not.toHaveBeenCalled()
    click(rowAction(harness.tree, song)); click(rowAction(harness.tree, song))
    await harness.flush()
    expect(deleteSong).not.toHaveBeenCalled()
    click(action(harness.tree, '삭제'))
    await harness.flush()
    expect(deleteSong).toHaveBeenCalledOnce()
    expect(deleteSong).toHaveBeenCalledWith(song.id)
    expect(trashSong).toHaveBeenCalledOnce()
    expect(trashSong).toHaveBeenCalledWith(song.id)
    await vi.waitFor(() => expect(listSongs).toHaveBeenCalledTimes(2))
  })

  it('확인 중 목록 갱신으로 대상이 사라지면 삭제 요청을 취소한다', async () => {
    const listSongs = vi.fn().mockResolvedValueOnce([song]).mockResolvedValue([])
    const deleteSong = vi.fn().mockResolvedValue(undefined)
    const api = { listSongs, deleteSong } as unknown as Api
    harness = new HookHarness(() => SongList({ api, onOpen: () => {}, onPrepare: () => {} }))
    await harness.flush()
    click(rowAction(harness.tree, song))
    await harness.flush()
    const table = findElement(harness.tree, (item) => Array.isArray(item.props.columns))!
    const columns = table.props.columns as { accessor: (item: SongSummary) => ReactNode }[]
    const status = columns[1].accessor(song) as Element
    await (status.props.refresh as () => Promise<void>)()
    await harness.flush()
    expect(dialog(harness.tree).props.isOpen).toBe(false)
    expect(deleteSong).not.toHaveBeenCalled()
  })

  it('확인 중 목록 갱신으로 대상이 읽을 수 있게 되면 삭제 요청을 취소한다', async () => {
    const readable = { ...song, unreadable: false }
    const listSongs = vi.fn().mockResolvedValueOnce([song]).mockResolvedValue([readable])
    const deleteSong = vi.fn()
    const api = { listSongs, deleteSong } as unknown as Api
    harness = new HookHarness(() => SongList({ api, onOpen: () => {}, onPrepare: () => {} }))
    await harness.flush()
    click(rowAction(harness.tree, song))
    await harness.flush()
    expect(dialog(harness.tree).props.isOpen).toBe(true)
    const table = findElement(harness.tree, (item) => Array.isArray(item.props.columns))!
    const columns = table.props.columns as { accessor: (item: SongSummary) => ReactNode }[]
    const status = columns[1].accessor(song) as Element
    await (status.props.refresh as () => Promise<void>)()
    await harness.flush()
    const updatedTable = findElement(harness.tree, (item) => Array.isArray(item.props.columns))!
    const updatedColumns = updatedTable.props.columns as { accessor: (item: SongSummary) => ReactNode }[]
    expect(updatedTable.props.data).toEqual([readable])
    expect(findElement(updatedColumns[0].accessor(readable), (item) => item.props.label === '삭제')).toBeUndefined()
    expect(dialog(harness.tree).props.isOpen).toBe(false)
    expect(deleteSong).not.toHaveBeenCalled()
  })

  it('확인 중 처리 엔진 연결이 바뀌면 이전 연결의 삭제 요청을 취소한다', async () => {
    const oldDelete = vi.fn()
    const newDelete = vi.fn()
    let api = { listSongs: async () => [song], deleteSong: oldDelete } as unknown as Api
    harness = new HookHarness(() => SongList({ api, onOpen: () => {}, onPrepare: () => {} }))
    await harness.flush()
    click(rowAction(harness.tree, song))
    await harness.flush()
    expect(dialog(harness.tree).props.isOpen).toBe(true)
    api = { listSongs: () => new Promise<SongSummary[]>(() => {}), deleteSong: newDelete } as unknown as Api
    harness.rerender()
    await harness.flush()
    expect(dialog(harness.tree).props.isOpen).toBe(false)
    expect(oldDelete).not.toHaveBeenCalled()
    expect(newDelete).not.toHaveBeenCalled()
  })
})
