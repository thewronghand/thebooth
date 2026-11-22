import { Button, Table, type TableColumn } from '@thewrong/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useConfirm } from '@/components/useConfirm'
import { useJob } from '@/hooks/useJob'
import { errorMessage, type Api, type SongSummary } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { useModels } from '@/lib/modelsContext'
import { IconAction } from './IconAction'
import { ExportSession } from './ExportSession'
import { canOpenSong, DEFAULT_SONG_SORT, openSongFromRow, type SongSort } from './songListLogic'
import { exportDisabledReason, songStatus, unresolvedAlignmentCount } from './songLogic'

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
  const unresolved = unresolvedAlignmentCount(song)
  return <span>{songStatus(song, state.snapshot)}{unresolved > 0 && <span className="block text-xs">가사 {unresolved}줄 확인 필요</span>}</span>
}

export function SongList({ api, onOpen, onPrepare }: Props) {
  const [songs, setSongs] = useState<SongSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [sort, setSort] = useState<SongSort>(DEFAULT_SONG_SORT)
  const [exportId, setExportId] = useState<string | null>(null)
  const { confirm, cancel, dialog } = useConfirm()
  const removeTarget = useRef<{ id: string; state: string } | null>(null)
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
  useEffect(() => { if (exportId) cancel() }, [exportId, cancel])
  useEffect(() => {
    if (removeTarget.current && songs && !songs.some((song) => song.id === removeTarget.current?.id && JSON.stringify(song) === removeTarget.current.state)) cancel()
  }, [songs, cancel])
  async function remove(song: SongSummary): Promise<void> {
    if (removeTarget.current || song.job) return
    removeTarget.current = { id: song.id, state: JSON.stringify(song) }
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
    { key: 'title', header: '제목', sortable: true, sortValue: (song) => song.title, width: 'calc(100% - 410px)', minWidth: 100, accessor: (song) => <span className="block min-w-0 truncate font-semibold" title={song.title}>{canOpenSong(song) ? <button type="button" className="block max-w-full truncate text-left hover:underline" onClick={(event) => { event.stopPropagation(); onOpen(song.id) }}>{song.title}</button> : song.title}</span> },
    { key: 'status', header: '상태', width: 125, minWidth: 110, accessor: (song) => <SongStatusCell key={song.id} song={song} refresh={refresh} /> },
    { key: 'lyrics', header: '가사', width: 60, minWidth: 60, accessor: (song) => song.unreadable ? '—' : song.has_lyrics ? '있음' : '없음' },
    { key: 'added_at', header: '추가한 날짜', sortable: true, sortValue: (song) => song.added_at ? new Date(song.added_at) : null, width: 110, minWidth: 100, accessor: (song) => song.added_at ? new Date(song.added_at).toLocaleDateString('ko-KR') : '—' },
    { key: 'actions', header: '동작', width: 115, minWidth: 115, accessor: (song) => <div className="flex gap-1">{!song.unreadable && <IconAction label={`‘${song.title}’ 내보내기`} icon="export" stopRowPropagation disabled={Boolean(exportDisabledReason(song))} reason={exportDisabledReason(song)} onClick={() => setExportId(song.id)} />}<IconAction label={`‘${song.title}’ 삭제`} icon="trash" stopRowPropagation danger disabled={Boolean(song.job)} reason={song.job ? song.job.kind === 'proxy' ? '미리보기 영상을 만드는 중입니다. 끝난 뒤 삭제할 수 있습니다.' : '작업이 끝난 뒤 삭제할 수 있습니다.' : null} onClick={() => void remove(song)} /></div> }
  ]
  return <section className="mt-8 space-y-5">
    {dialog}
    {exportId && <ExportSession api={api} id={exportId} onClose={() => setExportId(null)} onPrepare={onPrepare} onChanged={() => void refresh()} />}
    <div><h2 className="text-2xl font-bold">곡 보관함</h2><p className="mt-2 text-sm text-slate-600">음원 파일을 끌어다 놓거나 추가 버튼을 눌러 곡을 보관하세요.</p></div>
    {models && !models.some((model) => model.id === 'htdemucs' && model.installed && model.supported) && <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">기본 분리 모델이 없습니다. <Button type="button" appearance="link" color="inherit" className="font-semibold" onClick={onPrepare}>준비 화면에서 받기</Button></div>}
    {notice && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{notice}</p>}
    {error && <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error} <Button type="button" appearance="link" color="inherit" onClick={() => void refresh()}>다시 불러오기</Button></div>}
    {!songs && !error && <p className="text-sm text-slate-500">곡 목록을 불러오는 중…</p>}
    {songs && <div className="overflow-hidden rounded-lg bg-white"><Table data={songs} columns={columns} enableSorting sortCycle="toggle" sort={sort} onSortChange={(next) => {
      if (!next) setSort(DEFAULT_SONG_SORT)
      else if (next.key === 'title' || next.key === 'added_at') setSort(next.direction ? { key: next.key, direction: next.direction } : DEFAULT_SONG_SORT)
    }} getRowId={(song) => song.id} onRowClick={(song) => openSongFromRow(song, onOpen)} fillEmptyRows={false} emptyMessage="아직 곡이 없습니다. 추가 버튼을 눌러 첫 곡을 넣어 주세요." /></div>}
  </section>
}
