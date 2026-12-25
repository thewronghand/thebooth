import { useState } from 'react'
import { errorMessage, type Api, type Song } from '@/lib/api'
import { useNotifiedState } from './useNotifiedState'
import type { SettingWrites } from './useSettingWrites'

interface Options { writes: SettingWrites; notifyUnsaved: () => void; onSaved: (song: Song) => void }

export function useSongTitle(api: Api, song: Song, { writes, notifyUnsaved, onSaved }: Options) {
  const [titleEditing, setTitleEditing, titleEditingNow] = useNotifiedState(false, notifyUnsaved)
  const [title, setTitle, titleNow] = useNotifiedState(song.title, notifyUnsaved)
  const [artistEditing, setArtistEditing, artistEditingNow] = useNotifiedState(false, notifyUnsaved)
  const [artist, setArtist, artistNow] = useNotifiedState(song.artist ?? '', notifyUnsaved)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  function editTitle(editing: boolean): void { if (editing) setTitle(song.title); else setError(null); setTitleEditing(editing) }
  function editArtist(editing: boolean): void { if (editing) setArtist(song.artist ?? ''); else setError(null); setArtistEditing(editing) }
  async function saveTitle(draft: string): Promise<boolean> {
    const value = draft.trim()
    if (!value) { setError('곡 제목은 비워 둘 수 없습니다.'); return false }
    if (value === song.title) { setTitleEditing(false); setError(null); return true }
    if (!writes.begin()) { setError('설정 저장이 끝난 뒤 다시 시도해 주세요.'); return false }
    setPending(true)
    try { onSaved(await api.updateSong(song.id, { title: value })); setTitleEditing(false); setError(null); return true }
    catch (reason) { setError(errorMessage(reason, '제목을 저장하지 못했습니다.')); return false }
    finally { writes.end(); setPending(false) }
  }
  async function saveArtist(draft: string): Promise<boolean> {
    const value = draft.trim()
    if (value === (song.artist ?? '')) { setArtistEditing(false); setError(null); return true }
    if (!writes.begin()) { setError('설정 저장이 끝난 뒤 다시 시도해 주세요.'); return false }
    setPending(true)
    try { onSaved(await api.updateSong(song.id, { artist: value })); setArtistEditing(false); setError(null); return true }
    catch (reason) { setError(errorMessage(reason, '가수를 저장하지 못했습니다.')); return false }
    finally { writes.end(); setPending(false) }
  }
  return {
    pending, error,
    typing: (titleEditing && title.trim() !== song.title) || (artistEditing && artist.trim() !== (song.artist ?? '')),
    typingNow: () => (titleEditingNow.current && titleNow.current.trim() !== song.title) || (artistEditingNow.current && artistNow.current.trim() !== (song.artist ?? '')),
    stuck: (titleEditing || artistEditing) && error !== null,
    title: { editing: titleEditing, onEditingChange: editTitle, onDraftChange: (draft: string) => { setTitle(draft); setError(null) }, onCommit: (value: string) => writes.track(saveTitle(value)) },
    artist: { editing: artistEditing, onEditingChange: editArtist, onDraftChange: (draft: string) => { setArtist(draft); setError(null) }, onCommit: (value: string) => writes.track(saveArtist(value)) }
  }
}

export type SongTitle = ReturnType<typeof useSongTitle>
