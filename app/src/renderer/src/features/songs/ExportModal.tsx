import { AnimatedHeight, Button, Modal, Radio, Stepper } from '@thewrong/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useConfirm } from '@/components/useConfirm'
import type { Api, ExportSettings, JobSnapshot, Model, Song } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'
import { AlignmentNotice } from './AlignmentNotice'
import { ExportForm } from './ExportForm'
import { LyricsEditor } from './LyricsEditor'
import { SongJobProgress } from './SongJobProgress'
import { initialExport, lyricsStatus, mp4Reason, unresolvedAlignmentCount } from './songLogic'

interface Props {
  api: Api
  song: Song
  setSong: (song: Song) => void
  models: Model[] | null
  busy: boolean
  exportBlocked?: boolean
  visible: boolean
  error: string | null
  job: JobEventsState
  snapshot: JobSnapshot | null
  onClose: () => void
  onPrepare: () => void
  onMake: () => Promise<void>
  onChanged: () => void
  onCancel: () => void
  onExport: (form: ExportSettings) => Promise<boolean>
  onOpenEditor?: (index: number) => void
}

export function ExportModal({ api, song, setSong, models, busy, exportBlocked = false, visible, error, job, snapshot, onClose, onPrepare, onMake, onChanged, onCancel, onExport, onOpenEditor }: Props) {
  const [format, setFormat] = useState<'mp3' | 'mp4'>(() => song.export_defaults?.formats.includes('mp4') ? 'mp4' : 'mp3')
  const [alsoMp3, setAlsoMp3] = useState(() => Boolean(song.export_defaults?.formats.includes('mp4') && song.export_defaults.formats.includes('mp3')))
  const [form, setForm] = useState<ExportSettings>(() => {
    const initial = initialExport(song.export_defaults)
    return { ...initial, lyrics: song.export_defaults?.lyrics ?? (song.has_lyrics && song.status.alignment === 'ready') }
  })
  const [step, setStep] = useState<'format' | 'lyrics' | 'settings'>('format')
  const [editorOpen, setEditorOpen] = useState(() => Boolean(song.export_defaults?.lyrics && (!song.has_lyrics || song.status.alignment !== 'ready')))
  const [lyricsDirty, setLyricsDirty] = useState(false)
  const [timingDirty, setTimingDirty] = useState(false)
  const dirty = lyricsDirty || timingDirty
  const requestPending = useRef(false)
  // Modal은 닫힐 때 자식을 언마운트하므로 편집기 호스트를 숨긴 곳으로 옮겨 상태를 유지한다.
  const [editorHost] = useState(() => typeof document === 'undefined' ? null : document.createElement('div'))
  const editorParking = useRef<HTMLDivElement>(null)
  const placeEditor = useCallback((target: HTMLDivElement | null) => {
    if (editorHost) (target ?? editorParking.current)?.appendChild(editorHost)
  }, [editorHost])
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()
  const videoReason = mp4Reason(song, models, false)
  const ready = song.has_lyrics && song.status.alignment === 'ready' && !lyricsDirty
  const canNext = step === 'format' ? format === 'mp3' || !videoReason : form.lyrics === false || ready
  const steps = format === 'mp4' ? [{ id: 'format', label: '형식' }, { id: 'lyrics', label: '가사' }, { id: 'settings', label: '설정' }] : [{ id: 'format', label: '형식' }, { id: 'settings', label: '설정' }]
  const current = step === 'format' ? 0 : step === 'lyrics' ? 1 : steps.length - 1
  const unresolved = unresolvedAlignmentCount(song)
  const targetState = JSON.stringify([song.has_lyrics, song.lyrics_block_count, song.lyrics_revision, song.status.alignment, song.last_alignment_result, song.alignment_issues?.failed_blocks, song.alignment_issues?.resolved_blocks])
  useEffect(() => { if (!visible || busy) cancelConfirmation() }, [visible, busy, api, song.id, cancelConfirmation])
  useEffect(() => { cancelConfirmation() }, [song.id, targetState, lyricsDirty, timingDirty, format, step, form, cancelConfirmation])

  async function close(): Promise<void> {
    if (!visible || requestPending.current) return
    requestPending.current = true
    try {
      if (dirty && !await confirm({ title: '가사 편집 닫기', message: '저장하지 않은 가사나 타이밍이 있습니다. 닫을까요?', action: '닫기' })) return
      onClose()
    } finally { requestPending.current = false }
  }
  function selectFormat(next: 'mp3' | 'mp4'): void {
    if (next === 'mp4' && videoReason) return
    if (format === 'mp4') setAlsoMp3(form.formats.includes('mp3'))
    setFormat(next)
    setForm((previous) => ({ ...previous, formats: next === 'mp3' ? ['mp3'] : alsoMp3 ? ['mp3', 'mp4'] : ['mp4'] }))
  }
  function selectLyrics(value: boolean): void {
    setForm((previous) => ({ ...previous, lyrics: value }))
    if (value && (!song.has_lyrics || song.status.alignment !== 'ready')) setEditorOpen(true)
  }
  async function exportNow(value: ExportSettings): Promise<void> {
    if (!visible || busy || exportBlocked || requestPending.current) return
    requestPending.current = true
    try {
      if (dirty && !await confirm({ title: '가사 편집 닫기', message: '저장하지 않은 가사나 타이밍이 있습니다. 닫을까요?', action: '내보내기' })) return
      if (format === 'mp4' && value.lyrics !== false && unresolved > 0 && !await confirm({ title: '임시 타이밍 내보내기', message: `${unresolved}줄이 임시 타이밍입니다. 그대로 내보낼까요?`, action: '내보내기' })) return
      if (await onExport(value)) onClose()
    } finally { requestPending.current = false }
  }
  const editor = editorOpen && <LyricsEditor api={api} song={song} busy={busy} visible={visible && step === 'lyrics' && Boolean(form.lyrics)} onSaved={setSong} onMake={onMake} onChanged={onChanged} onDirtyChange={setLyricsDirty} onTimingDirtyChange={setTimingDirty} onOpenEditor={onOpenEditor} />
  return <>
    {dialog}
    <div ref={editorParking} hidden />
    {editor && editorHost && createPortal(editor, editorHost)}
    <Modal isOpen={visible} onClose={() => void close()} title="내보내기" widthPx={step === 'lyrics' && editorOpen && form.lyrics ? 960 : 680}
      footer={<div className="flex justify-between gap-2 border-t border-slate-200 px-5 py-4"><Button variant="secondary" appearance="outlined" onClick={() => void close()}>닫기</Button><div className="flex gap-2">{step !== 'format' && <Button variant="secondary" appearance="outlined" onClick={() => setStep(step === 'settings' && format === 'mp4' ? 'lyrics' : 'format')}>이전</Button>}{step !== 'settings' && <Button disabled={!canNext || busy} onClick={() => setStep(step === 'format' && format === 'mp4' ? 'lyrics' : 'settings')}>다음</Button>}</div></div>}>
      <AnimatedHeight><div className="space-y-5 px-5 pb-5">
        <Stepper aria-label="내보내기 단계" currentStep={current} steps={steps} />
        {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
        {step === 'format' && <fieldset className="space-y-3"><legend className="font-semibold">출력 형식</legend><Radio.Group className="space-y-3"><Radio.Item name="export-format" value="mp4" checked={format === 'mp4'} disabled={Boolean(videoReason)} onChange={() => selectFormat('mp4')}>영상 (MP4)</Radio.Item><Radio.Item name="export-format" value="mp3" checked={format === 'mp3'} onChange={() => selectFormat('mp3')}>음성 (MP3)</Radio.Item></Radio.Group>{videoReason && <p className="text-sm text-slate-600">{videoReason} {videoReason.includes('준비 화면') && <Button appearance="link" color="inherit" onClick={onPrepare}>준비 화면</Button>}</p>}</fieldset>}
        {step === 'lyrics' && <div className="space-y-4"><fieldset className="space-y-3"><legend className="font-semibold">가사</legend><Radio.Group className="space-y-3"><Radio.Item name="export-lyrics" value="none" checked={form.lyrics === false} onChange={() => selectLyrics(false)}>가사 없이</Radio.Item><Radio.Item name="export-lyrics" value="include" checked={form.lyrics === true} onChange={() => selectLyrics(true)}>가사 넣기</Radio.Item></Radio.Group></fieldset>
          {form.lyrics && <><p className="text-sm text-slate-600">{!song.has_lyrics ? '저장된 가사가 없습니다.' : lyricsStatus(song)}</p><Button size="small" variant="secondary" appearance="outlined" onClick={() => setEditorOpen(true)}>가사 편집</Button><AlignmentNotice issue={unresolved > 0 ? song.alignment_issues ?? null : null} /></>}
          {snapshot?.kind === 'make' && <SongJobProgress state={job} fallback={snapshot} onCancel={onCancel} />}
        </div>}
        {editorOpen && <div ref={placeEditor} hidden={step !== 'lyrics' || !form.lyrics}>{editorHost ? null : editor}</div>}
        <div hidden={step !== 'settings'}><ExportForm api={api} song={song} setSong={setSong} models={models} busy={busy} exportBlocked={exportBlocked} onPrepare={onPrepare} onExport={(value) => void exportNow(value)} value={form} onChange={setForm} /></div>
      </div></AnimatedHeight>
    </Modal>
  </>
}
