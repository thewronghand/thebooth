import { afterEach, describe, expect, it, vi } from 'vitest'
import { Table, type ColumnSort, type TableColumn } from '@thewrong/ui'
import type { Api, SongSummary } from '@/lib/api'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))

import { SongList } from '@/features/songs/SongList'

const base: SongSummary = {
  id: 'old', title: '가', added_at: '2026-11-12T00:00:00Z', unreadable: false,
  status: { separation: 'none', notes: 'none', alignment: 'none' }, has_lyrics: false, job: null
}
const songs = [base, { ...base, id: 'new', title: '나', added_at: '2026-11-13T00:00:00Z' }]
let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined })

describe('곡 목록 정렬 콜백의 방어 처리', () => {
  it('알 수 없는 열은 무시하고 정렬 해제는 기본 날짜순으로 되돌린다', async () => {
    const api = { listSongs: async () => songs } as Api
    harness = new HookHarness(() => SongList({ api, onOpen: () => {}, onPrepare: () => {} }))
    await harness.flush()
    const table = () => {
      const view = findElement(harness!.tree, (element) => element.type === Table)
      if (!view) throw new Error('곡 목록이 없습니다.')
      return view.props as { data: SongSummary[]; columns: TableColumn<SongSummary>[]; sort: ColumnSort; onSortChange: (sort: ColumnSort | null) => void }
    }
    expect(table().data).toBe(songs)
    expect(table().sort).toEqual({ key: 'added_at', direction: 'desc' })
    expect(table().columns.find((column) => column.key === 'title')?.sortValue?.(songs[1])).toBe('나')
    table().onSortChange({ key: 'title', direction: 'asc' })
    await harness.flush()
    expect(table().sort).toEqual({ key: 'title', direction: 'asc' })
    table().onSortChange({ key: 'status', direction: 'desc' })
    await harness.flush()
    expect(table().sort).toEqual({ key: 'title', direction: 'asc' })
    table().onSortChange(null)
    await harness.flush()
    expect(table().sort).toEqual({ key: 'added_at', direction: 'desc' })
    table().onSortChange({ key: 'title', direction: 'asc' })
    await harness.flush()
    table().onSortChange({ key: 'title', direction: null })
    await harness.flush()
    expect(table().sort).toEqual({ key: 'added_at', direction: 'desc' })
  })
})
