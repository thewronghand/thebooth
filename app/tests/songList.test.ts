import { describe, expect, it, vi } from 'vitest'
import { canOpenSong, openSongFromRow } from '@/features/songs/songListLogic'
import type { SongSummary } from '@/lib/api'

const base: SongSummary = {
  id: '20261113-aaaaaa', title: '가', added_at: '2026-11-11T00:00:00Z',
  status: { separation: 'none', notes: 'none', alignment: 'none' },
  has_lyrics: false, unreadable: false, job: null
}
const songs: SongSummary[] = [
  { ...base, id: 'old', title: '다', added_at: '2026-11-11T00:00:00Z' },
  { ...base, id: 'new', title: '가', added_at: '2026-11-13T00:00:00Z' },
  { ...base, id: 'middle', title: '나', added_at: '2026-11-12T00:00:00Z' },
  { ...base, id: 'broken', title: '읽을 수 없는 곡', added_at: null, unreadable: true }
]

describe('곡 목록 행 선택', () => {
  it('정상 행만 상세로 열고 읽을 수 없는 행은 열지 않는다', () => {
    const open = vi.fn()
    openSongFromRow(songs[1], open)
    openSongFromRow(songs[3], open)
    expect(open).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledWith('new')
    expect(canOpenSong(songs[3])).toBe(false)
  })
})
