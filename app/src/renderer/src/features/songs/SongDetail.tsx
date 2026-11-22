import { Button, Input } from '@thewrong/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useConfirm } from '@/components/useConfirm'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { useJob } from '@/hooks/useJob'
import { ApiError, errorMessage, type Api, type ExportSettings, type Song, type Variant } from '@/lib/api'
import { initialJobEventsState, isTerminal } from '@/lib/jobEvents'
import { useModels } from '@/lib/modelsContext'
import { ExportModal } from './ExportModal'
import { IconAction } from './IconAction'
import { SongJobProgress } from './SongJobProgress'
import { SongSetupModal } from './SongSetupModal'
import { currentJobId, lyricsStatus, missingMakeModels } from './songLogic'

interface Props { api: Api; id: string; visible: boolean; onBack: () => void; onPrepare: () => void; onDeleted: (notice: string | null) => void }
const statusLabel = { none: '없음', ready: '완료', stale: '다시 필요' } as const

export function SongDetail({ api, id, visible, onBack, onPrepare, onDeleted }: Props) {
  const [song, setSongState] = useState<Song | null>(null)
  const [error, setError] = useState<string | null>(null)
  const revision = useRef(0)
  const setSong = useCallback((value: Song) => {
    revision.current += 1
    setSongState(value)
  }, [])
  const refresh = useCallback(async () => {
    const request = ++revision.current
    try {
      const value = await api.getSong(id)
      if (request !== revision.current) return null
      setSongState(value); setError(null)
      return value
    } catch (reason) {
      if (request === revision.current) {
        if (reason instanceof ApiError && (reason.status === 404 || reason.status === 400)) setSongState(null)
        setError(errorMessage(reason, '곡을 불러오지 못했습니다.'))
      }
      return null
    }
  }, [api, id])
  useEffect(() => {
    const request = ++revision.current
    void api.getSong(id).then((value) => {
      if (request === revision.current) { setSongState(value); setError(null) }
    }).catch((reason: unknown) => {
      if (request === revision.current) setError(errorMessage(reason, '곡을 불러오지 못했습니다.'))
    })
    return () => { revision.current += 1 }
  }, [api, id])
  if (!song) return <section className="mt-8 space-y-4"><Button variant="secondary" appearance="outlined" onClick={onBack}>목록으로</Button><p className="text-sm text-slate-600">{error ?? '곡을 불러오는 중…'}</p></section>
  return <>{error && <p className="mt-6 text-sm text-rose-700" role="alert">{error} <Button type="button" appearance="link" color="inherit" onClick={() => void refresh()}>다시 불러오기</Button></p>}<SongEditor key={song.id} api={api} song={song} setSong={setSong} refresh={refresh} visible={visible} onBack={onBack} onPrepare={onPrepare} onDeleted={onDeleted} /></>
}

function SongEditor({ api, song, setSong, refresh, visible, onBack, onPrepare, onDeleted }: Omit<Props, 'id'> & { song: Song; setSong: (song: Song) => void; refresh: () => Promise<Song | null> }) {
  const { models } = useModels()
  const [title, setTitle] = useState(song.title)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorIndex, setEditorIndex] = useState<number | null>(null)
  const [requestedJob, setRequestedJob] = useState<string | null>(null)
  const [requestedKind, setRequestedKind] = useState<'make' | 'export' | 'proxy' | null>(null)
  const [requestedVariants, setRequestedVariants] = useState<Variant[] | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [logError, setLogError] = useState<string | null>(null)
  const completed = useRef<Set<string>>(new Set())
  const removeRequest = useRef(false)
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()
  const refreshSong = useCallback(async () => {
    const value = await refresh()
    if (value) setRequestedJob((requested) => requested && (value.job?.job_id === requested || value.last_job?.id === requested || value.last_proxy_job?.id === requested) ? null : requested)
  }, [refresh])
  const jobId = currentJobId(song, requestedJob)
  const job = useJob(jobId)
  const streamed = job.snapshot?.id === jobId ? job.snapshot : null
  const last = song.last_job?.id === jobId ? song.last_job : song.last_proxy_job?.id === jobId ? song.last_proxy_job : null
  const snapshot = last && isTerminal(last.status) ? last : streamed ?? last
  const displayedJob = { ...job, snapshot }
  useEffect(() => {
    if (!snapshot || snapshot.id !== jobId || !isTerminal(snapshot.status) || completed.current.has(snapshot.id)) return
    completed.current.add(snapshot.id)
    void refreshSong()
  }, [jobId, snapshot, refreshSong])
  const activeJobId = song.job?.job_id
  useEffect(() => {
    if (!activeJobId) return
    let active = true
    let timer: number
    const poll = async () => {
      await refreshSong()
      if (active) timer = window.setTimeout(() => void poll(), 5_000)
    }
    timer = window.setTimeout(() => void poll(), 5_000)
    return () => { active = false; window.clearTimeout(timer) }
  }, [activeJobId, refreshSong])
  const jobKind = snapshot?.kind ?? song.job?.kind ?? requestedKind
  const active = pending || Boolean(song.job)
  const editingBusy = pending || (Boolean(song.job) && song.job?.kind !== 'proxy')
  const timingSnapshot = snapshot && snapshot.kind !== 'proxy' && isTerminal(snapshot.status) ? snapshot : song.last_job && isTerminal(song.last_job.status) ? song.last_job : null
  const missingModel = missingMakeModels(song, models)
  const needsWork = song.status.separation !== 'ready' || song.status.notes !== 'ready' || (song.has_lyrics && song.status.alignment !== 'ready')
  useEffect(() => {
    if (!visible || active || exportOpen) cancelConfirmation()
  }, [visible, active, exportOpen, cancelConfirmation])
  useEffect(() => { cancelConfirmation() }, [api, cancelConfirmation])

  async function update(body: { title?: string; make_settings?: Partial<Song['make_settings']> }): Promise<boolean> {
    setError(null); setPending(true)
    try { setSong(await api.updateSong(song.id, body)); return true }
    catch (reason) { setError(errorMessage(reason, '곡 설정을 바꾸지 못했습니다.')); return false }
    finally { setPending(false) }
  }
  async function start(kind: 'make' | 'export', form?: ExportSettings): Promise<boolean> {
    setError(null); setPending(true)
    try {
      const response = kind === 'make' ? await api.makeSong(song.id) : await api.exportSong(song.id, form!)
      setRequestedJob(response.job_id)
      setRequestedKind(kind)
      setRequestedVariants(kind === 'export' && form ? form.variants : null)
      await refreshSong()
      return true
    } catch (reason) { setError(errorMessage(reason, '작업을 시작하지 못했습니다.')); return false }
    finally { setPending(false) }
  }
  async function startProxy(): Promise<boolean> {
    setError(null)
    try {
      const response = await api.startPreviewVideo(song.id)
      if ('job_id' in response) { setRequestedJob(response.job_id); setRequestedKind('proxy') }
      await refreshSong()
      return true
    } catch (reason) { setError(errorMessage(reason, '미리보기 영상을 만들지 못했습니다.')); return false }
  }
  const lyricsStatusText = lyricsStatus(song)
  const logPath = song.last_alignment_log
  async function showLog(): Promise<void> {
    if (!logPath) return
    try { await window.thebooth.showAlignmentLog(logPath); setLogError(null) }
    catch { setLogError('정렬 기록을 열 수 없습니다.') }
  }
  async function cancel(): Promise<void> {
    if (!jobId) return
    try { await api.cancelJob(jobId) }
    catch (reason) { setError(errorMessage(reason, '취소를 요청하지 못했습니다.')) }
  }
  async function remove(): Promise<void> {
    if (removeRequest.current || active || !visible) return
    removeRequest.current = true
    try {
      if (!await confirm({ title: '곡 삭제', message: '이 곡을 삭제할까요? 되살리려면 휴지통에서 꺼내야 합니다.', action: '삭제' })) return
      setPending(true); setError(null)
      await api.deleteSong(song.id)
      try { await window.thebooth.trashSong(song.id); onDeleted(null) }
      catch { onDeleted('곡은 목록에서 빠졌지만 휴지통에 보내지 못했습니다.') }
    } catch (reason) { setError(errorMessage(reason, '곡을 삭제하지 못했습니다.')); setPending(false) }
    finally { removeRequest.current = false }
  }

  if (editorOpen) return <EditorScreen api={api} song={song} visible={visible} busy={editingBusy} initialIndex={editorIndex} reloadKey={timingSnapshot ? `${timingSnapshot.id}:${timingSnapshot.status}` : null} jobProgress={jobId && jobKind ? <SongJobProgress state={displayedJob} fallback={snapshot} compact onCancel={() => void cancel()} /> : null} jobError={error} onBack={() => setEditorOpen(false)} onSaved={setSong} onChanged={() => void refreshSong()} onMake={() => start('make')} onStartProxy={startProxy} />

  return <div className="mt-8 space-y-6">
    {dialog}
    <Button variant="secondary" appearance="outlined" onClick={onBack}>목록으로</Button>
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6"><div className="flex flex-wrap items-center gap-2"><label htmlFor="song-title" className="sr-only">곡 제목</label><Input id="song-title" variant="box" containerProps={{ className: 'min-w-0 flex-1' }} className="[&_input]:text-lg [&_input]:font-bold" value={title} onChange={(event) => setTitle(event.target.value)} /><Button size="small" variant="secondary" appearance="outlined" disabled={pending || !title.trim() || title.trim() === song.title} onClick={() => void update({ title: title.trim() })}>제목 저장</Button></div><p className="break-all text-sm text-slate-500">원곡: {song.source.original_name}</p></section>
    {error && <p className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700" role="alert">{error}</p>}
    <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6"><div className="flex items-center justify-between gap-3"><h2 className="text-xl font-bold">만들기</h2><Button size="small" variant="secondary" appearance="outlined" disabled={editingBusy} onClick={() => setSettingsOpen(true)}>만들기 설정</Button></div>
      <ul className="flex flex-wrap gap-3 text-sm text-slate-600"><li>분리: {statusLabel[song.status.separation]}</li><li>음표: {statusLabel[song.status.notes]}</li><li>가사 정렬: {statusLabel[song.status.alignment]}</li><li>타이밍 수정 {song.timing_modified_blocks ?? 0}블록</li></ul>
      {missingModel && <p className="text-sm text-amber-700">필요한 모델을 받아 주세요. <Button type="button" appearance="link" color="inherit" className="font-semibold" onClick={onPrepare}>준비 화면</Button></p>}
      <Button disabled={editingBusy || Boolean(missingModel) || !needsWork} onClick={() => void start('make')}>{needsWork && song.status.separation === 'none' && song.status.notes === 'none' ? '만들기' : needsWork ? '다시 만들기' : '만들기 완료'}</Button>
    </section>
    <p className="text-sm text-slate-700">{lyricsStatusText} {logPath && <Button appearance="link" color="inherit" onClick={() => void showLog()}>정렬 기록 열기</Button>}</p>
    {logError && <p className="text-sm text-rose-700" role="alert">{logError}</p>}
    <div><Button disabled={song.status.separation !== 'ready'} onClick={() => { setError(null); setEditorIndex(null); setEditorOpen(true) }}>편집기 열기</Button>{song.status.separation !== 'ready' && <p className="mt-1 text-sm text-slate-600">편집기를 열려면 먼저 보컬 분리를 마쳐 주세요.</p>}</div>
    <Button onClick={() => { setError(null); setExportOpen(true) }}>내보내기…</Button>
    {jobId && jobKind && <SongJobProgress state={displayedJob} fallback={snapshot} variants={requestedVariants ?? song.export_defaults?.variants ?? []} onCancel={() => void cancel()} />}
    {jobKind === 'proxy' && song.last_job && <SongJobProgress state={initialJobEventsState} fallback={song.last_job} variants={song.export_defaults?.variants ?? []} onCancel={() => {}} />}
    <div><IconAction label="곡 삭제" icon="trash" danger disabled={Boolean(active)} onClick={() => void remove()} />{song.job?.kind === 'proxy' && <p className="text-xs text-slate-600">미리보기 영상을 만드는 중입니다. 끝난 뒤 삭제할 수 있습니다.</p>}</div>
    {exportOpen && <ExportModal api={api} song={song} setSong={setSong} models={models} busy={editingBusy} exportBlocked={editingBusy} visible={visible} error={error} job={displayedJob} snapshot={snapshot} onClose={() => setExportOpen(false)} onPrepare={onPrepare} onMake={async () => { await start('make') }} onChanged={() => void refreshSong()} onCancel={() => void cancel()} onExport={(form) => start('export', form)} onOpenEditor={(index) => { setError(null); setExportOpen(false); setEditorIndex(index); setEditorOpen(true) }} />}
    {settingsOpen && <SongSetupModal api={api} song={song} isOpen={visible} onClose={() => setSettingsOpen(false)} onPrepare={onPrepare} onCreated={() => {}} onSaved={setSong} />}
  </div>
}
