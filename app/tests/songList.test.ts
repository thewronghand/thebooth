import { describe, expect, it, vi } from 'vitest'
import { canOpenSong, DEFAULT_SONG_SORT, nextSongSort, openSongFromRow, sortSongs } from '@/features/songs/songListLogic'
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

describe('곡 목록 정렬과 행 선택', () => {
  it('날짜 최신순이 기본이며 날짜 오름차순도 선택한다', () => {
    expect(sortSongs(songs, DEFAULT_SONG_SORT).map((song) => song.id)).toEqual(['new', 'middle', 'old', 'broken'])
    const asc = nextSongSort(DEFAULT_SONG_SORT, 'added_at')
    expect(asc.direction).toBe('asc')
    expect(sortSongs(songs, asc).map((song) => song.id)).toEqual(['old', 'middle', 'new', 'broken'])
    expect(nextSongSort(asc, 'added_at').direction).toBe('desc')
    expect(songs[0].id).toBe('old')
  })
  it('제목 정렬 방향을 바꿀 수 있다', () => {
    const asc = nextSongSort(DEFAULT_SONG_SORT, 'title')
    expect(sortSongs(songs.slice(0, 3), asc).map((song) => song.title)).toEqual(['가', '나', '다'])
    const desc = nextSongSort(asc, 'title')
    expect(sortSongs(songs.slice(0, 3), desc).map((song) => song.title)).toEqual(['다', '나', '가'])
  })
  it('정상 행만 상세로 열고 읽을 수 없는 행은 열지 않는다', () => {
    const open = vi.fn()
    openSongFromRow(songs[1], open)
    openSongFromRow(songs[3], open)
    expect(open).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledWith('new')
    expect(canOpenSong(songs[3])).toBe(false)
  })
})
