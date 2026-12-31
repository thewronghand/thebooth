import { AnimatedHeight, Button, Modal } from '@thewrong/ui'
import { useRef, useState } from 'react'
import { useConfirm } from '@/components/useConfirm'
import { useRunningCloseToast } from '@/components/runningCloseToast'
import { WriteHelpView } from '@/components/WriteHelpView'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'
import type { Api, ExportRequest, ExportSettings, JobSnapshot, Model, Orientation, Song, Variant } from '@/lib/api'
import { checkFolder, type WriteHelp } from '@/lib/folderCheck'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { ExportForm } from './ExportForm'
import { previewScene } from './ExportPreview'
import { SongJobProgress } from './SongJobProgress'
import { initialExport, showsScreen, unresolvedAlignmentCount } from './songLogic'
import { initialTasteStart } from '@/features/editor/tasteSegment'
import { bridge } from '@/lib/bridge'
import { reportFailure } from '@shared/reportFailure'

interface Props {
  song: Song
  models: Model[] | null
  busy: boolean
  visible: boolean
  error: string | null
  job: JobEventsState
  snapshot: JobSnapshot | null
  variants: Variant[]
  onClose: () => void
  onPrepare: () => void
  onCancel: () => void
  onExport: (form: ExportRequest) => Promise<boolean>
  api?: Api
  playhead?: { position: number; duration: number }
  onBeforePreview?: () => void
  onRetryProxy?: () => void
}

export function ExportModal({ song, models, busy, visible, error, job, snapshot, variants, onClose, onPrepare, onCancel, onExport, api, playhead, onBeforePreview, onRetryProxy }: Props) {
  const [savedFolder] = useState(() => song.export_defaults?.output_dir ?? '')
  const [form, setForm] = useState<ExportSettings>(() => ({ ...initialExport(song.export_defaults), output_dir: song.export_defaults?.output_dir_picked ? savedFolder : '', file_name: song.title, lyrics: song.has_lyrics && song.status.alignment === 'ready' ? song.export_defaults?.lyrics ?? true : false }))
  const [previewStart] = useState(() => initialTasteStart(playhead?.position ?? 0, playhead?.duration ?? 0))
  const [scene] = useState(() => previewScene(playhead?.position ?? 0, playhead?.duration ?? 0))
  const [orientation, setOrientation] = useState<Orientation>('landscape')
  const [defaultFolder, setDefaultFolder] = useState<string | null>(null)
  useAbortableEffect((signal) => {
    void bridge().getFolderSettings().then((settings) => settings.exportFolder ?? null, (reason: unknown) => { reportFailure('[export] 폴더 설정 읽기 실패', reason); return null }).then((folder) => {
      if (signal.aborted) return
      setDefaultFolder(folder)
      setForm((previous) => previous.output_dir ? previous : { ...previous, output_dir: folder ?? savedFolder })
    })
  }, [savedFolder])
  const [progress, setProgress] = useState(() => song.job?.kind === 'export' || song.last_job?.kind === 'export')
  const request = useRef(false)
  const checkedFolder = useRef<string | null>(null)
  const [folderHelp, setFolderHelp] = useState<WriteHelp | null>(null)
  async function checkChosen(path: string): Promise<WriteHelp | null> {
    if (!api) return null
    setFolderHelp(null)
    const failure = await checkFolder(api, path)
    if (!failure) checkedFolder.current = path
    return failure
  }
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()
  const unresolved = unresolvedAlignmentCount(song)
  const exportSnapshot = snapshot?.kind === 'export' ? snapshot : song.last_job?.kind === 'export' ? song.last_job : null
  const active = Boolean(song.job?.kind === 'export' || (exportSnapshot && !isTerminal(exportSnapshot.status)))
  const warnCloseWhileRunning = useRunningCloseToast(active)
  const targetState = JSON.stringify([song.has_lyrics, song.lyrics_revision, song.status.alignment, song.alignment_issues?.failed_blocks, song.alignment_issues?.resolved_blocks])
  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => cancelConfirmation())
  }, [song.id, targetState, form, cancelConfirmation])
  useReleaseEffect(() => { if (!visible || busy) cancelConfirmation() }, [visible, busy, cancelConfirmation])

  async function exportNow(value: ExportRequest): Promise<void> {
    if (!visible || busy || request.current) return
    request.current = true
    try {
      if (api && value.output_dir && checkedFolder.current !== value.output_dir) {
        const failure = await checkFolder(api, value.output_dir)
        setFolderHelp(failure)
        if (failure) return
        checkedFolder.current = value.output_dir
      }
      if (showsScreen(value) && value.lyrics !== false && unresolved > 0 && !await confirm({ title: '임시 타이밍 내보내기', message: `${unresolved}줄이 임시 타이밍입니다. 그대로 내보낼까요?`, action: '내보내기' })) return
      if (await onExport({ ...value, output_dir_picked: Boolean(value.output_dir_picked) && value.output_dir !== defaultFolder })) setProgress(true)
    } finally { request.current = false }
  }
  function close(): void {
    if (active) { warnCloseWhileRunning({ label: '내보내기', onClose, onCancelJob: onCancel }); return }
    onClose()
  }
  return <div className="contents" onDragOver={(event) => { event.preventDefault(); event.stopPropagation() }} onDrop={(event) => { event.preventDefault(); event.stopPropagation() }}>
    {dialog}
    <Modal open={visible} onClose={close} title="내보내기" widthPx={560}
      footer={<div className="flex justify-between gap-2 border-t border-slate-200 px-5 py-4"><Button variant="secondary" appearance="outlined" onClick={close}>닫기</Button>{progress ? !active && <Button onClick={() => setProgress(false)}>새로 내보내기</Button> : <div ref={setActions} className="flex gap-2" />}</div>}>
      <AnimatedHeight><div className="space-y-5 px-5 pb-5">
        {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
        {progress ? <SongJobProgress state={{ ...job, snapshot: exportSnapshot, error: (job.snapshot?.kind ?? song.job?.kind) === 'export' ? job.error : null }} fallback={exportSnapshot} variants={variants} onCancel={onCancel} /> : <>
          {folderHelp && <WriteHelpView help={folderHelp}><p>저장 폴더에 쓸 수 없어 내보내지 않았어요. 아래 [폴더 선택]으로 다른 폴더를 골라 주세요.</p></WriteHelpView>}
          <ExportForm song={song} models={models} busy={busy} onPrepare={onPrepare} onExport={(value) => void exportNow(value)} value={form} onChange={setForm} orientation={orientation} onOrientation={setOrientation} actionsTarget={actions} checkFolder={api ? checkChosen : undefined} api={api} previewStart={previewStart} scene={scene} onRetryProxy={onRetryProxy} onBeforePreview={onBeforePreview} />
        </>}
      </div></AnimatedHeight>
    </Modal>
  </div>
}
