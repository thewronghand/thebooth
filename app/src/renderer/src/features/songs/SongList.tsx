import { Button, Table, type TableColumn } from '@thewrong/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useConfirm } from '@/components/useConfirm'
import { useJob } from '@/hooks/useJob'
import { errorMessage, type Api, type SongSummary } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { useModels } from '@/lib/modelsContext'
import { IconAction } from './IconAction'
import { canOpenSong, DEFAULT_SONG_SORT, openSongFromRow, sortSongs, type SongSort } from './songListLogic'
import { songStatus } from './songLogic'

interface Props {
  api: Api
  onOpen: (id: string) => void
  onPrepare: () => void
}

function SongStatusCell({ song, refresh }: { song: SongSummary; refresh: () => Promise<void> }) {
  const handled = useRef<string | null>(null)
  const onUpdate = useCallback((state: JobEventsState) => {
    const snapshot = state.snapshot
    if (snapshot && isTerminal(snapshot.status) && handled.current !== snapshot.id) {
      handled.current = snapshot.id
      void refresh()
    }
  }, [refresh])
  const state = useJob(song.job?.job_id ?? null, onUpdate)
  return <span>{songStatus(song, state.snapshot)}</span>
}

export function SongList({ api, onOpen, onPrepare }: Props) {
  const [songs, setSongs] = useState<SongSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [sort, setSort] = useState<SongSort>(DEFAULT_SONG_SORT)
  const { confirm, cancel, dialog } = useConfirm()
  const removeTarget = useRef<string | null>(null)
  const { models } = useModels()
  const refresh = useCallback(async () => {
    try { setSongs(await api.listSongs()); setError(null) }
    catch (reason) { setError(errorMessage(reason, '곡 목록을 불러오지 못했습니다.')) }
  }, [api])
  useEffect(() => {
    let active = true
    void api.listSongs().then((items) => { if (active) setSongs(items) }).catch((reason: unknown) => { if (active) setError(errorMessage(reason, '곡 목록을 불러오지 못했습니다.')) })
    return () => { active = false }
  }, [api])
  useEffect(() => { cancel() }, [api, cancel])
  useEffect(() => {
    if (removeTarget.current && songs && !songs.some((song) => song.id === removeTarget.current && song.unreadable)) cancel()
  }, [songs, cancel])
  async function remove(song: SongSummary): Promise<void> {
    if (removeTarget.current) return
    removeTarget.current = song.id
    try {
      if (!await confirm({ title: '곡 삭제', message: '이 곡을 삭제할까요? 되살리려면 휴지통에서 꺼내야 합니다.', action: '삭제' })) return
      setError(null); setNotice(null)
      await api.deleteSong(song.id)
      try { await window.thebooth.trashSong(song.id) }
      catch { setNotice('곡은 목록에서 빠졌지만 휴지통에 보내지 못했습니다.') }
      await refresh()
    } catch (reason) { setError(errorMessage(reason, '곡을 삭제하지 못했습니다.')) }
    finally { removeTarget.current = null }
  }
  const columns: TableColumn<SongSummary>[] = [
    { key: 'title', header: '제목', sortable: true, width: 'calc(100% - 380px)', minWidth: 200, accessor: (song) => <div className="flex min-w-0 items-center justify-between gap-2"><span className="min-w-0 flex-1 truncate font-semibold" title={song.title}>{canOpenSong(song) ? <button type="button" title={song.title} className="block max-w-full truncate text-left hover:underline" onClick={(event) => { event.stopPropagation(); onOpen(song.id) }}>{song.title}</button> : song.title}</span>{song.unreadable && <span className="shrink-0" onClick={(event) => event.stopPropagation()}><IconAction label="삭제" icon="trash" danger onClick={() => void remove(song)} /></span>}</div> },
    { key: 'status', header: '상태', width: 150, minWidth: 140, accessor: (song) => <SongStatusCell key={song.id} song={song} refresh={refresh} /> },
    { key: 'lyrics', header: '가사', width: 80, minWidth: 80, accessor: (song) => song.unreadable ? '—' : song.has_lyrics ? '있음' : '없음' },
    { key: 'added_at', header: '추가한 날짜', sortable: true, width: 150, minWidth: 130, accessor: (song) => song.added_at ? new Date(song.added_at).toLocaleDateString('ko-KR') : '—' }
  ]
  return <section className="mt-8 space-y-5">
    {dialog}
    <div><h2 className="text-2xl font-bold">곡 보관함</h2><p className="mt-2 text-sm text-slate-600">음원 파일을 끌어다 놓거나 추가 버튼을 눌러 곡을 보관하세요.</p></div>
    {models && !models.some((model) => model.id === 'htdemucs' && model.installed && model.supported) && <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">기본 분리 모델이 없습니다. <Button type="button" appearance="link" className="text-inherit font-semibold" onClick={onPrepare}>준비 화면에서 받기</Button></div>}
    {notice && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{notice}</p>}
    {error && <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error} <Button type="button" appearance="link" className="text-inherit" onClick={() => void refresh()}>다시 불러오기</Button></div>}
    {!songs && !error && <p className="text-sm text-slate-500">곡 목록을 불러오는 중…</p>}
    {/* Table은 정렬 상태를 외부에서 제어받지 않으므로 initialSort로 맞춰 두고 onSortChange로 앱 상태를 따라가게 한다. Table을 다시 마운트하면 두 상태가 어긋난다 */}
    {songs && <div className="overflow-hidden rounded-lg bg-white"><Table data={sortSongs(songs, sort)} columns={columns} serverSideSorting sortCycle="toggle" initialSort={DEFAULT_SONG_SORT} onSortChange={(next) => {
      if (!next) setSort(DEFAULT_SONG_SORT)
      else if (next.key === 'title' || next.key === 'added_at') setSort(next.direction ? { key: next.key, direction: next.direction } : DEFAULT_SONG_SORT)
    }} getRowId={(song) => song.id} onRowClick={(song) => openSongFromRow(song, onOpen)} fillEmptyRows={false} emptyMessage="아직 곡이 없습니다. 추가 버튼을 눌러 첫 곡을 넣어 주세요." /></div>}
  </section>
}
