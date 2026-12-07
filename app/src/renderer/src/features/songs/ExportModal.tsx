import { AnimatedHeight, Button, Modal, Radio, Stepper } from '@thewrong/ui'
import { useRef, useState } from 'react'
import { useConfirm } from '@/components/useConfirm'
import { useRunningCloseToast } from '@/components/runningCloseToast'
import { WriteHelpView } from '@/components/WriteHelpView'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'
import type { Api, ExportSettings, JobSnapshot, Model, Song, Variant } from '@/lib/api'
import { checkFolder, type WriteHelp } from '@/lib/folderCheck'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { ExportForm } from './ExportForm'
import { SongJobProgress } from './SongJobProgress'
import { initialExport, mp4Problem, unresolvedAlignmentCount } from './songLogic'
import { bridge } from '@/lib/bridge'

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
  onExport: (form: ExportSettings) => Promise<boolean>
  /** 저장 폴더 쓰기 확인(사이드카 /fs/probe)에 쓴다. 없으면 확인하지 않는다. */
  api?: Api
}

export function ExportModal({ song, models, busy, visible, error, job, snapshot, variants, onClose, onPrepare, onCancel, onExport, api }: Props) {
  const [format, setFormat] = useState<'mp3' | 'mp4'>(() => song.export_defaults?.formats?.includes('mp4') ? 'mp4' : 'mp3')
  const [alsoMp3, setAlsoMp3] = useState(() => Boolean(song.export_defaults?.formats?.includes('mp4') && song.export_defaults.formats.includes('mp3')))
  const [form, setForm] = useState<ExportSettings>(() => ({ ...initialExport(song.export_defaults), lyrics: song.has_lyrics && song.status.alignment === 'ready' ? song.export_defaults?.lyrics ?? true : false }))
  const [step, setStep] = useState<'format' | 'settings'>('format')
  // 이 곡에서 내보낸 적이 없어 저장 폴더가 비어 있으면 설정한 내보내기 폴더를 기본값으로 채운다(사용자가 그새 고른 값은 두기).
  const [openedWithoutFolder] = useState(() => !form.output_dir)
  useAbortableEffect((signal) => {
    if (!openedWithoutFolder) return
    void bridge().getFolderSettings().then((settings) => {
      const folder = settings.exportFolder
      if (!signal.aborted && folder) setForm((previous) => previous.output_dir ? previous : { ...previous, output_dir: folder })
    }).catch((reason: unknown) => console.error('[export] 폴더 설정 읽기 실패', reason))
  }, [openedWithoutFolder])
  const [progress, setProgress] = useState(() => song.job?.kind === 'export' || song.last_job?.kind === 'export')
  const request = useRef(false)
  // 이번에 쓰기 확인을 통과한 저장 폴더. 곡에 저장된 폴더·설정 기본값처럼 고르지 않은 폴더는 내보내기 직전에 한 번 확인한다.
  const checkedFolder = useRef<string | null>(null)
  const [folderHelp, setFolderHelp] = useState<WriteHelp | null>(null)
  async function checkChosen(path: string): Promise<WriteHelp | null> {
    if (!api) return null
    // 다시 고르면 모달의 이전 안내는 지운다. 새 폴더도 막히면 ExportForm이 폴더 줄 아래에 안내를 띄운다(중복 방지).
    setFolderHelp(null)
    const failure = await checkFolder(api, path)
    if (!failure) checkedFolder.current = path
    return failure
  }
  // 내보내기 버튼은 모달 푸터에 둔다
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()
  const videoReason = mp4Problem(song, models, false)
  const unresolved = unresolvedAlignmentCount(song)
  const exportSnapshot = snapshot?.kind === 'export' ? snapshot : song.last_job?.kind === 'export' ? song.last_job : null
  const active = Boolean(song.job?.kind === 'export' || (exportSnapshot && !isTerminal(exportSnapshot.status)))
  // 내보내기가 끝나면(또는 모달이 사라지면) 닫기 경고 토스트도 닫는다
  const warnCloseWhileRunning = useRunningCloseToast(active)
  const targetState = JSON.stringify([song.has_lyrics, song.lyrics_revision, song.status.alignment, song.alignment_issues?.failed_blocks, song.alignment_issues?.resolved_blocks])
  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => cancelConfirmation())
  }, [song.id, targetState, form, step, cancelConfirmation])
  useReleaseEffect(() => { if (!visible || busy) cancelConfirmation() }, [visible, busy, cancelConfirmation])

  function selectFormat(next: 'mp3' | 'mp4'): void {
    if (next === 'mp4' && videoReason) return
    if (format === 'mp4') setAlsoMp3(form.formats.includes('mp3'))
    setFormat(next)
    setForm((previous) => ({ ...previous, formats: next === 'mp3' ? ['mp3'] : alsoMp3 ? ['mp3', 'mp4'] : ['mp4'] }))
  }
  async function exportNow(value: ExportSettings): Promise<void> {
    if (!visible || busy || request.current) return
    request.current = true
    try {
      if (api && value.output_dir && checkedFolder.current !== value.output_dir) {
        const failure = await checkFolder(api, value.output_dir)
        setFolderHelp(failure)
        if (failure) return
        checkedFolder.current = value.output_dir
      }
      if (format === 'mp4' && value.lyrics !== false && unresolved > 0 && !await confirm({ title: '임시 타이밍 내보내기', message: `${unresolved}줄이 임시 타이밍입니다. 그대로 내보낼까요?`, action: '내보내기' })) return
      if (await onExport(value)) setProgress(true)
    } finally { request.current = false }
  }
  function close(): void {
    if (active) { warnCloseWhileRunning({ label: '내보내기', onClose, onCancelJob: onCancel }); return }
    onClose()
  }
  return <div className="contents" onDragOver={(event) => { event.preventDefault(); event.stopPropagation() }} onDrop={(event) => { event.preventDefault(); event.stopPropagation() }}>
    {dialog}
    <Modal isOpen={visible} onClose={close} title="내보내기" widthPx={680}
      footer={<div className="flex justify-between gap-2 border-t border-slate-200 px-5 py-4"><Button variant="secondary" appearance="outlined" onClick={close}>닫기</Button>{progress ? !active && <Button onClick={() => { setProgress(false); setStep('format') }}>새로 내보내기</Button> : <div className="flex gap-2">{step === 'settings' && <Button variant="secondary" appearance="outlined" onClick={() => setStep('format')}>이전</Button>}{step === 'format' && <Button disabled={(format === 'mp4' && Boolean(videoReason)) || busy} onClick={() => setStep('settings')}>다음</Button>}{step === 'settings' && <div ref={setActions} className="flex gap-2" />}</div>}</div>}>
      <AnimatedHeight><div className="space-y-5 px-5 pb-5">
        {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
        {progress ? <SongJobProgress state={{ ...job, snapshot: exportSnapshot, error: (job.snapshot?.kind ?? song.job?.kind) === 'export' ? job.error : null }} fallback={exportSnapshot} variants={variants} onCancel={onCancel} /> : <>
          <Stepper aria-label="내보내기 단계" currentStep={step === 'format' ? 0 : 1} steps={[{ id: 'format', label: '형식' }, { id: 'settings', label: '설정' }]} />
          {step === 'format' && <fieldset className="space-y-3"><legend className="font-semibold">출력 형식</legend><Radio.Group className="space-y-3"><Radio.Item name="export-format" value="mp4" checked={format === 'mp4'} disabled={Boolean(videoReason)} onChange={() => selectFormat('mp4')}>영상 (MP4)</Radio.Item><Radio.Item name="export-format" value="mp3" checked={format === 'mp3'} onChange={() => selectFormat('mp3')}>음성 (MP3)</Radio.Item></Radio.Group>{videoReason && <p className="text-sm text-slate-600">{videoReason.message} {videoReason.settings && <Button appearance="link" color="inherit" onClick={onPrepare}>환경 설정</Button>}</p>}</fieldset>}
          {step === 'settings' && folderHelp && <WriteHelpView help={folderHelp}><p>저장 폴더에 쓸 수 없어 내보내지 않았어요. 아래 [폴더 선택]으로 다른 폴더를 골라 주세요.</p></WriteHelpView>}
          {step === 'settings' && <ExportForm song={song} models={models} busy={busy} onPrepare={onPrepare} onExport={(value) => void exportNow(value)} value={form} onChange={setForm} actionsTarget={actions} checkFolder={api ? checkChosen : undefined} />}
        </>}
      </div></AnimatedHeight>
    </Modal>
  </div>
}
