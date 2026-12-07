import { Button, Modal, Select, type SelectOption } from '@thewrong/ui'
import { useCallback, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useChoice } from '@/components/useChoice'
import { useConfirm } from '@/components/useConfirm'
import { useRunningCloseToast } from '@/components/runningCloseToast'
import { FCPE_SIZE, MODEL_SUMMARIES, formatSize, modelOption } from '@/features/prepare/modelDisplay'
import { useModelInstalls, type ModelPullBinding } from '@/features/prepare/useModelInstalls'
import { CLEAN_LYRICS_DRAFT, LyricsEditor, lyricsUnsaved, sameLyricsDraft, type LyricsDraftStatus } from '@/features/songs/LyricsEditor'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { initialSetup } from '@/features/songs/songSetup'
import { errorMessage, type Api, type JobSnapshot, type Model, type Song } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import type { LeaveDecision, LeaveGuardRegistration, LeaveReason, RegisterLeaveGuard } from './leaveGuards'
import { TastePanel, type TasteCommands } from './TastePanel'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'

interface Props {
  api: Api
  song: Song
  models: Model[] | null
  modelsError?: string | null
  modelPull: ModelPullBinding
  visible: boolean
  mandatory: boolean
  pending: boolean
  error: string | null
  snapshot: JobSnapshot | null
  job: JobEventsState
  onSaved: (song: Song) => void
  onUpdate: (settings: Partial<Song['make_settings']>) => Promise<Song | null>
  onMake: () => Promise<boolean>
  onCancel: () => void
  onClose: () => void
  onBack: () => void
  onPrepare: () => void
  onFinished: (attention: boolean) => void
  playhead?: { position: number; duration: number }
  onBeforeTaste?: () => void
  registerLeaveGuard?: RegisterLeaveGuard
}

export function MakeModal({ api, song, models, modelsError, modelPull, visible, mandatory, pending, error, snapshot, job, onSaved, onUpdate, onMake, onCancel, onClose, onBack, onPrepare, onFinished, playhead, onBeforeTaste, registerLeaveGuard }: Props) {
  const [form, setForm] = useState(() => initialSetup(song))
  const [step, setStep] = useState<'settings' | 'lyrics' | 'progress'>(() => song.job?.kind === 'make' ? 'progress' : 'settings')
  const [lyricsMounted, setLyricsMounted] = useState(false)
  const [lyricsActions, setLyricsActions] = useState<HTMLDivElement | null>(null)
  const [lyricsStep, setLyricsStep] = useState<'paste' | 'ruby'>('paste')
  const [lyricsDraft, setLyricsDraftState] = useState(CLEAN_LYRICS_DRAFT)
  const [lyricsClearedWith, setLyricsClearedWith] = useState<boolean | null>(null)
  if (lyricsClearedWith !== null && lyricsClearedWith !== song.has_lyrics) setLyricsClearedWith(null)
  const dirty = lyricsClearedWith === null && lyricsUnsaved(lyricsDraft, song.has_lyrics)
  const registration = useRef<LeaveGuardRegistration | null>(null)
  const setLyricsDraft = useCallback((value: LyricsDraftStatus) => {
    setLyricsClearedWith(null)
    setLyricsDraftState((previous) => sameLyricsDraft(previous, value) ? previous : value)
  }, [])
  const [localError, setLocalError] = useState<string | null>(() => {
    const last = song.last_job
    if (!mandatory || song.job?.kind === 'make' || last?.kind !== 'make') return null
    if (last.status === 'failed') return last.error ?? '만들기에 실패했습니다.'
    return last.status === 'cancelled' ? '만들기가 취소되었습니다.' : null
  })
  const [alignmentFailure, setAlignmentFailure] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const taste = useRef<TasteCommands>(null)
  const [tastePlayhead] = useState(() => playhead ?? { position: 0, duration: 0 })
  const request = useRef(false)
  const lyricsSubmitting = useRef(false)
  const [priorJob, setPriorJob] = useState<string | null>(() => song.job?.kind === 'make' ? null : song.last_job?.id ?? null)
  const [editorHost] = useState(() => typeof document === 'undefined' ? null : document.createElement('div'))
  const editorParking = useRef<HTMLDivElement>(null)
  const placeEditor = useCallback((target: HTMLDivElement | null) => {
    if (editorHost) (target ?? editorParking.current)?.appendChild(editorHost)
  }, [editorHost])
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()
  const { choose: chooseRunning, dialog: runningDialog } = useChoice<'leave' | 'cancel-job'>()
  const cancelJobOnLeave = useRef(false)
  const running = step === 'progress' && !alignmentFailure
  const warnCloseWhileRunning = useRunningCloseToast(running && song.job?.kind === 'make')
  const settingsChanged = form.modelId !== song.make_settings.model_id || form.pitchExtractor !== song.make_settings.pitch_extractor
  const needsWork = song.status.separation !== 'ready' || song.status.notes !== 'ready' || (song.has_lyrics && song.status.alignment !== 'ready')
  const unchanged = !needsWork && !settingsChanged && !dirty
  const skipBlocked = !needsWork && !settingsChanged && !song.has_lyrics
  const targetState = JSON.stringify([song.has_lyrics, song.lyrics_revision, song.status, song.make_settings, song.job?.job_id, form.modelId, form.pitchExtractor])
  useReleaseEffect(() => {
    if (!visible || pending) cancelConfirmation()
    if (!visible) taste.current?.stop()
  }, [visible, pending, cancelConfirmation])
  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => cancelConfirmation())
  }, [api, song.id, targetState, dirty, step, cancelConfirmation])
  const finishedJob = running && snapshot && snapshot.kind === 'make' && isTerminal(snapshot.status) && snapshot.id !== priorJob && song.last_job?.id === snapshot.id ? snapshot : null
  if (finishedJob && finishedJob.status !== 'done') {
    if (finishedJob.status === 'failed' && song.status.separation === 'ready' && song.status.notes === 'ready' && (finishedJob.detail?.kind === 'alignment' || song.has_lyrics)) {
      setAlignmentFailure(true)
    } else {
      setLocalError(finishedJob.error ?? (finishedJob.status === 'cancelled' ? '만들기가 취소되었습니다.' : '만들기에 실패했습니다.'))
      setStep('settings')
    }
  }
  const available = (id: string) => models?.some((model) => model.id === id && model.installed && model.supported) ?? false
  const separators = models?.filter((model) => model.purpose === 'vocal-separation') ?? []
  const installs = useModelInstalls(api, modelPull, models)
  const options: SelectOption[] = separators.map((model) => installs.decorate(modelOption(model), model))
  if (!separators.some((model) => model.id === form.modelId)) options.unshift({ value: form.modelId, label: `${form.modelId} (목록 확인 중)`, disabled: true })
  const rmvpe = models?.find((model) => model.id === 'rmvpe')
  const pitchOptions: SelectOption[] = [
    { value: 'fcpe', label: 'FCPE', trailing: formatSize(FCPE_SIZE), description: MODEL_SUMMARIES.fcpe },
    rmvpe ? installs.decorate(modelOption(rmvpe, 'RMVPE'), rmvpe) : { value: 'rmvpe', label: models ? 'RMVPE (목록에 없음)' : 'RMVPE (목록 확인 중)', description: MODEL_SUMMARIES.rmvpe, disabled: true }
  ]
  const missing = [!available(form.modelId) && form.modelId, form.pitchExtractor === 'rmvpe' && !available('rmvpe') && 'rmvpe'].filter((value): value is string => Boolean(value))
  const installableHere = missing.length > 0 && missing.every((id) => models?.some((model) => model.id === id && model.supported))
  async function saveSettings(withLyrics: boolean): Promise<boolean> {
    if (!models || missing.length || (withLyrics && !available('whisper-large-v3'))) {
      setLocalError('필요한 모델을 환경 설정에서 받아 주세요.')
      return false
    }
    setLocalError(null)
    return Boolean(await onUpdate({ model_id: form.modelId, pitch_extractor: form.pitchExtractor }))
  }
  async function start(): Promise<void> {
    setPriorJob(song.last_job?.id ?? null)
    taste.current?.stop()
    if (await onMake()) { setAlignmentFailure(false); setStep('progress') }
  }
  async function withoutLyrics(): Promise<void> {
    if (request.current || pending || skipBlocked) return
    request.current = true; setSubmitting(true)
    try {
      if ((dirty || song.has_lyrics) && !await confirm({ title: '가사 없이 만들기', message: song.has_lyrics ? '저장된 가사를 지우고 가사 없이 만들까요?' : '입력한 가사를 버리고 가사 없이 만들까요?', action: '가사 없이 만들기' })) return
      if (!await saveSettings(false)) return
      if (song.has_lyrics) {
        try { onSaved(await api.saveLyricsEditor(song.id, { text: '', language: song.make_settings.lyrics_lang, ruby: false, format: 'auto', blocks: [] })) }
        catch (reason) { setLocalError(errorMessage(reason, '가사를 지우지 못했습니다.')); return }
      }
      setLyricsClearedWith(song.has_lyrics)
      await start()
    } finally { request.current = false; setSubmitting(false) }
  }
  async function confirmLeave(reason: LeaveReason = 'navigate'): Promise<LeaveDecision> {
    const close = reason === 'close'
    cancelJobOnLeave.current = false
    if (lyricsSubmitting.current || submitting) return { blocked: '가사를 저장하는 중이라 지금은 이동할 수 없어요. 저장이 끝난 뒤 다시 시도해 주세요.' }
    if (pending) return { blocked: '요청을 처리하는 중이라 지금은 이동할 수 없어요. 잠시 후 다시 시도해 주세요.' }
    if (running && song.job?.kind === 'make') {
      const choice = await chooseRunning(close
        ? { title: '만들기 진행 중', message: '만들기가 진행 중이에요. 창을 닫으면 앱이 종료되어 만들기가 중단돼요.', cancelLabel: '계속 보기', options: [{ value: 'leave', label: '닫기', primary: true }] }
        : { title: '만들기 진행 중', message: '만들기가 진행 중이에요. 이동해도 작업은 계속돼요.', cancelLabel: '계속 보기', options: [{ value: 'cancel-job', label: '만들기 취소하고 이동' }, { value: 'leave', label: '이동', primary: true }] })
      if (choice === null) return false
      cancelJobOnLeave.current = choice === 'cancel-job'
    }
    return !dirty || await confirm({ title: '만들기 닫기', message: `저장하지 않은 가사가 있습니다. 버리고 ${close ? '닫을까요?' : '이동할까요?'}`, action: close ? '버리고 닫기' : '버리고 이동' })
  }
  function leftWithChain(): void {
    if (!cancelJobOnLeave.current) return
    cancelJobOnLeave.current = false
    onCancel()
  }
  const guards = useLatestRef({
    ask: confirmLeave,
    left: leftWithChain,
    busy: () => lyricsSubmitting.current || submitting || pending,
    flush: async () => dirty ? '만들기 창에서 저장하지 않은 가사는 프로젝트 파일에 들어가지 않았어요.' : null,
    unsaved: dirty
  })
  useAbortableEffect((signal) => {
    const registered = registerLeaveGuard?.({ ask: (reason) => guards.current.ask(reason), onLeave: () => guards.current.left(), beforeSave: () => guards.current.flush(), unsaved: () => guards.current.unsaved, busy: () => guards.current.busy() }) ?? null
    registration.current = registered
    signal.addEventListener('abort', () => { registered?.(); registration.current = null })
  }, [registerLeaveGuard, guards])
  useApplyEffect(() => registration.current?.changed(), [dirty])
  async function leave(back: boolean): Promise<void> {
    if (request.current || lyricsSubmitting.current || submitting || pending || !visible) return
    if (back && registerLeaveGuard) { onBack(); return }
    request.current = true
    try {
      if (dirty && !await confirm({ title: '만들기 닫기', message: `저장하지 않은 가사가 있습니다. ${back ? '시작 화면으로 돌아갈까요?' : '닫을까요?'}`, action: back ? '시작 화면으로' : '닫기' })) return
      const close = () => { if (back) onBack(); else if (alignmentFailure) onFinished(true); else onClose() }
      if (running && song.job?.kind === 'make') { warnCloseWhileRunning({ label: '만들기', onClose: close, onCancelJob: onCancel }); return }
      close()
    } finally { request.current = false }
  }
  const dismissible = (!mandatory || alignmentFailure) && !submitting && !pending
  const editor = lyricsMounted && <LyricsEditor api={api} song={song} busy={pending} submitDisabled={unchanged} reuseSavedForMake visible={visible && step === 'lyrics'} onSaved={onSaved} beforeSave={() => saveSettings(true)} onMake={start} onDraftChange={setLyricsDraft} onSubmittingChange={(value) => { lyricsSubmitting.current = value; setSubmitting(value) }} submitLabel="만들기" actionsTarget={lyricsActions} onStepChange={setLyricsStep} />
  return <>
    {dialog}
    {runningDialog}
    <div ref={editorParking} hidden />
    {editor && editorHost && createPortal(editor, editorHost)}
    <Modal isOpen={visible} onClose={() => { if (dismissible) void leave(false) }} dismissible={dismissible} title={step === 'lyrics' ? '가사 넣기' : mandatory ? '만들기' : '다시 만들기'} widthPx={step === 'lyrics' ? 960 : 680}
      footer={<div className="flex justify-between gap-2 border-t border-slate-200 px-5 py-4">{mandatory ? <Button variant="secondary" appearance="outlined" disabled={pending || submitting} onClick={() => void leave(true)}>시작 화면으로</Button> : <Button variant="secondary" appearance="outlined" disabled={pending || submitting} onClick={() => void leave(false)}>닫기</Button>}<div className="flex gap-2">{alignmentFailure && <Button onClick={() => onFinished(true)}>편집기로</Button>}{step === 'settings' && <Button disabled={!models || Boolean(missing.length) || pending || submitting} onClick={() => { taste.current?.stop(); setLyricsMounted(true); setStep('lyrics') }}>다음</Button>}{step === 'lyrics' && <>{lyricsStep === 'paste' && <Button variant="secondary" appearance="outlined" disabled={pending || submitting} onClick={() => setStep('settings')}>이전</Button>}{lyricsStep === 'paste' && <Button variant="secondary" appearance="outlined" disabled={pending || submitting || skipBlocked} onClick={() => void withoutLyrics()}>건너뛰기</Button>}<div ref={setLyricsActions} className="flex gap-2" /></>}</div></div>}>
      <div className="space-y-5 px-5 pb-5">
        {(localError || error) && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{localError ?? error} {localError?.includes('모델') && <Button appearance="link" color="inherit" onClick={onPrepare}>환경 설정</Button>}</p>}
        {step !== 'progress' && unchanged && <p className="text-sm text-slate-600">이미 이 설정으로 만들어져 있습니다.</p>}
        {step === 'settings' && <fieldset disabled={pending} className="space-y-5">
          <p className="break-all text-sm text-slate-600">원곡: {song.source?.original_name ?? '없음'}</p>
          <section aria-labelledby="make-separation" className="space-y-3">
            <h3 id="make-separation" className="text-sm font-semibold">보컬 분리</h3>
            <Select id="make-model" variant="box" label="모델" labelOption="sustain" value={form.modelId} disabled={!models} options={options} onChange={(value) => { setForm((current) => ({ ...current, modelId: value })); taste.current?.selectModel(value) }} />
          </section>
          <section aria-labelledby="make-pitch" className="space-y-3">
            <h3 id="make-pitch" className="text-sm font-semibold">음높이 추출</h3>
            <Select id="make-extractor" variant="box" label="모델" labelOption="sustain" value={form.pitchExtractor} disabled={!models} options={pitchOptions} onChange={(value) => setForm((current) => ({ ...current, pitchExtractor: value === 'rmvpe' ? 'rmvpe' : 'fcpe' }))} />
          </section>
          {installs.error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{installs.error}</p>}
          {/* 외부 제약: 스크린 리더는 새로 생긴 live region을 읽지 않을 수 있다. */}
          <span role="status" className="sr-only">{installs.announcement}</span>
          {(modelsError || !models || missing.length > 0) && <p className="rounded-lg bg-amber-50 p-3 text-sm" role={modelsError ? 'alert' : undefined}>{modelsError ?? (models ? `필요한 모델: ${missing.join(', ')}${installableHere ? '. 드롭다운 항목의 + 로도 받을 수 있어요.' : ''}` : '모델 상태를 확인하는 중입니다.')} <Button appearance="link" color="inherit" onClick={onPrepare}>환경 설정</Button></p>}
        </fieldset>}
        {step !== 'progress' && <div hidden={step !== 'settings'}><TastePanel ref={taste} api={api} song={song} models={models} selectedModel={form.modelId} position={tastePlayhead.position} duration={tastePlayhead.duration} onBeforePlay={() => onBeforeTaste?.()} /></div>}
        {lyricsMounted && <div ref={placeEditor} hidden={step !== 'lyrics'}>{editorHost ? null : editor}</div>}
        {step === 'progress' && <SongJobProgress state={job} fallback={snapshot} onCancel={onCancel} />}
      </div>
    </Modal>
  </>
}
