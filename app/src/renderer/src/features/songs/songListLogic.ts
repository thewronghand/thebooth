import type { SongSummary } from '@/lib/api'

export type SongSort = { key: 'title' | 'added_at'; direction: 'asc' | 'desc' }
export const DEFAULT_SONG_SORT: SongSort = { key: 'added_at', direction: 'desc' }

export function canOpenSong(song: SongSummary): boolean {
  return !song.unreadable
}

export function openSongFromRow(song: SongSummary, onOpen: (id: string) => void): void {
  if (canOpenSong(song)) onOpen(song.id)
}
