import type { SongSummary } from '@/lib/api'

export type SongSort = { key: 'title' | 'added_at'; direction: 'asc' | 'desc' }
export const DEFAULT_SONG_SORT: SongSort = { key: 'added_at', direction: 'desc' }

export function nextSongSort(current: SongSort, key: SongSort['key']): SongSort {
  return { key, direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc' }
}

export function sortSongs(songs: SongSummary[], sort: SongSort): SongSummary[] {
  return [...songs].sort((left, right) => {
    const a = left[sort.key]
    const b = right[sort.key]
    if (a === null) return b === null ? 0 : 1
    if (b === null) return -1
    const comparison = a.localeCompare(b, 'ko', { numeric: sort.key === 'title' })
    return sort.direction === 'asc' ? comparison : -comparison
  })
}

export function canOpenSong(song: SongSummary): boolean {
  return !song.unreadable
}

export function openSongFromRow(song: SongSummary, onOpen: (id: string) => void): void {
  if (canOpenSong(song)) onOpen(song.id)
}
