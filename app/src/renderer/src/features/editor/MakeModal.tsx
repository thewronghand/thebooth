import { Button, Modal } from '@thewrong/ui'
import { useCallback, useRef, useState } from 'react'
import { useConfirm } from '@/components/useConfirm'
import { useParked } from '@/components/useParked'
import { AlignWaitLine } from '@/features/onboarding/AlignWaitLine'
import type { ModelPullBinding } from '@/features/prepare/useModelInstalls'
import { CLEAN_LYRICS_DRAFT, LyricsEditor, lyricsUnsaved, sameLyricsDraft, type LyricsDraftStatus } from '@/features/songs/LyricsEditor'
import { finishedMakeId } from '@/features/songs/songLogic'
import type { OpenAlignmentHelp } from '@/features/songs/AlignmentHelp'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { errorMessage, type Api, type JobSnapshot, type Model, type Song } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import type { RemakeTarget } from './editorProps'
import type { RegisterLeaveGuard } from './leaveGuards'
import { MakeFooter, type MakeStep } from './MakeFooter'
import { makeSettings } from './makeSettings'
import { SoundStatus } from './SoundStatus'
import { soundReady, soundState } from './soundState'
import { TastePanel, type TasteCommands } from './TastePanel'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'
import type { AlignWait, MakeStarted } from './useAlignWait'
import { useMakeClose } from './useMakeClose'
import { useMakeForm, useMakeModels } from './useMakeSetup'

const ALREADY_MADE = '이미 이 설정으로 만들어져 있습니다.'
const MODEL_NEEDED = '필요한 모델을 환경 설정에서 받아 주세요.'
const TASTE_LOCKED = '곡을 처리하는 동안에는 맛보기를 만들 수 없어요.'

function firstStep(song: Song, first: boolean, remake: RemakeTarget): MakeStep {
  if (song.job?.kind === 'make') return 'progress'
  const processed = song.sound_only || song.job?.kind === 'prepare' || song.last_job?.kind === 'prepare'
  return (first ? processed : remake === 'lyrics') ? 'lyrics' : 'settings'
}

interface Props {
  api: Api
  song: Song
  models: Model[] | null
  modelsError?: string | null
  modelPull: ModelPullBinding
  visible: boolean
  first: boolean
  remake: RemakeTarget
  pending: boolean
  error: string | null
  snapshot: JobSnapshot | null
  job: JobEventsState
  onSaved: (song: Song) => void
  onUpdate: (settings: Partial<Song['make_settings']>) => Promise<Song | null>
  onMake: () => Promise<MakeStarted>
  alignWait?: AlignWait
  waitingSound?: boolean
  onProcess: () => Promise<boolean>
  onCancel: () => void
  onClose: () => void
  onPrepare: () => void
  onFinished: (attention: boolean) => void
  onAlignmentHelp?: OpenAlignmentHelp
  playhead?: { position: number; duration: number }
  onBeforeTaste?: () => void
  registerLeaveGuard?: RegisterLeaveGuard
}

export function MakeModal({ api, song, models, modelsError, modelPull, visible, first, remake, pending, error, snapshot, job, alignWait, waitingSound = false, onSaved, onUpdate, onMake, onProcess, onCancel, onClose, onPrepare, onFinished, onAlignmentHelp, playhead, onBeforeTaste, registerLeaveGuard }: Props) {
  const taste = useRef<TasteCommands>(null)
  const setup = useMakeForm(song, taste)
  const { form } = setup
  const [step, setStep] = useState(() => firstStep(song, first, remake))
  const shownStep = waitingSound ? 'progress' : step
  const [lyricsMounted, setLyricsMounted] = useState(step === 'lyrics')
  const [lyricsActions, setLyricsActions] = useState<HTMLDivElement | null>(null)
  const [lyricsStep, setLyricsStep] = useState<'paste' | 'ruby'>('paste')
  const [lyricsDraft, setLyricsDraftState] = useState(CLEAN_LYRICS_DRAFT)
  const [lyricsClearedWith, setLyricsClearedWith] = useState<boolean | null>(null)
  if (lyricsClearedWith !== null && lyricsClearedWith !== song.has_lyrics) setLyricsClearedWith(null)
  const dirty = lyricsClearedWith === null && lyricsUnsaved(lyricsDraft, song.has_lyrics)
  const setLyricsDraft = useCallback((value: LyricsDraftStatus) => {
    setLyricsClearedWith(null)
    setLyricsDraftState((previous) => sameLyricsDraft(previous, value) ? previous : value)
  }, [])
  const [localError, setLocalError] = useState<string | null>(() => {
    const last = song.last_job
    if (!first || song.job?.kind === 'make' || last?.kind !== 'make') return null
    if (last.status === 'failed') return last.error ?? '만들기에 실패했습니다.'
    return last.status === 'cancelled' ? '만들기가 취소되었습니다.' : null
  })
  const [alignmentFailure, setAlignmentFailure] = useState(false)
  const [fixingLyrics, setFixingLyrics] = useState(false)
  const gpuFailure = alignmentFailure && song.last_job?.detail?.kind === 'gpu'
  const [submitting, setSubmitting] = useState(false)
  const [tastePlayhead] = useState(() => playhead ?? { position: 0, duration: 0 })
  const request = useRef(false)
  const lyricsSubmitting = useRef(false)
  const [priorJob, setPriorJob] = useState(() => finishedMakeId(song))
  const lyricsPlace = useParked()
  const tastePlace = useParked()
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()
  const lyricsOnly = !first && remake === 'lyrics'
  const processing = song.job?.kind === 'prepare'
  const running = step === 'progress' && !alignmentFailure
  const sound = soundState(song, job)
  const soundShown = first || sound?.phase === 'failed' || sound?.phase === 'cancelled'
  const working = processing ? '곡 처리' : running && song.job?.kind === 'make' ? '만들기' : null
  const settingsChanged = form.modelId !== song.make_settings.model_id || form.pitchExtractor !== song.make_settings.pitch_extractor
  const needsWork = !soundReady(song) || (song.has_lyrics && song.status.alignment !== 'ready')
  const madeReason = !first && !needsWork && !settingsChanged && !dirty ? ALREADY_MADE : null
  const targetState = JSON.stringify([song.has_lyrics, song.lyrics_revision, song.make_settings, processing ? null : song.job?.job_id, form.modelId, form.pitchExtractor])
  useReleaseEffect(() => {
    if (!visible || pending) cancelConfirmation()
    if (!visible) taste.current?.stop()
  }, [visible, pending, cancelConfirmation])
  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => cancelConfirmation())
  }, [api, song.id, targetState, dirty, step, cancelConfirmation])
  const finishedJob = running && snapshot && snapshot.kind === 'make' && isTerminal(snapshot.status) && snapshot.id !== priorJob && song.last_job?.id === snapshot.id ? snapshot : null
  if (finishedJob && finishedJob.status !== 'done') {
    if (finishedJob.status === 'failed' && soundReady(song) && (finishedJob.detail?.kind === 'alignment' || song.has_lyrics)) {
      setAlignmentFailure(true)
    } else {
      setLocalError(finishedJob.error ?? (finishedJob.status === 'cancelled' ? '만들기가 취소되었습니다.' : '만들기에 실패했습니다.'))
      if (lyricsOnly) setLyricsMounted(true)
      setStep(lyricsOnly ? 'lyrics' : 'settings')
    }
  }
  const choices = useMakeModels(api, modelPull, models, form, !first && song.has_lyrics && !alignWait?.waitable)
  const { available, missing } = choices
  const aligner = available('whisper-large-v3') || alignWait?.waitable === true
  async function exclusive(task: () => Promise<void>, ask?: () => Promise<boolean>): Promise<void> {
    if (request.current || lyricsSubmitting.current || pending) return
    request.current = true
    try {
      if (ask && !await ask()) return
      setSubmitting(true)
      await task()
    } finally { request.current = false; setSubmitting(false) }
  }
  async function saveSettings(withLyrics: boolean): Promise<Song | null> {
    const soundMissing = missing.length > 0 && (settingsChanged || !soundReady(song))
    if (!models || soundMissing || (withLyrics && !aligner)) {
      setLocalError(MODEL_NEEDED)
      return null
    }
    setLocalError(null)
    return onUpdate({ model_id: form.modelId, pitch_extractor: form.pitchExtractor })
  }
  async function start(): Promise<void> {
    setPriorJob(finishedMakeId(song))
    taste.current?.stop()
    if (await onMake() === true) { setAlignmentFailure(false); setFixingLyrics(false); setStep('progress') }
  }
  const retry = () => exclusive(async () => {
    if (!aligner) { setLocalError(MODEL_NEEDED); return }
    setLocalError(null); await start()
  })
  async function processSound(): Promise<boolean> {
    const saved = await saveSettings(false)
    if (!saved) return false
    if (soundReady(saved) && saved.job?.kind !== 'prepare') return true
    taste.current?.cancel()
    return onProcess()
  }
  const next = () => exclusive(async () => {
    taste.current?.stop()
    if (await processSound()) { setLyricsMounted(true); setStep('lyrics') }
  })
  const remakeSound = () => exclusive(async () => { if (await saveSettings(song.has_lyrics)) await start() })
  function editLyrics(): void {
    setAlignmentFailure(false); setFixingLyrics(true); setLyricsMounted(true); setStep('lyrics')
  }
  const withoutLyrics = () => exclusive(async () => {
    if (!await saveSettings(false)) return
    if (song.has_lyrics) {
      try { onSaved(await api.saveLyricsEditor(song.id, { text: '', language: song.make_settings.lyrics_lang, ruby: false, format: 'auto', blocks: [] })) }
      catch (reason) { setLocalError(errorMessage(reason, '가사를 지우지 못했습니다.')); return }
    }
    setLyricsClearedWith(song.has_lyrics)
    await start()
  }, async () => !(dirty || song.has_lyrics) || confirm({ title: '가사 없이 만들기', message: song.has_lyrics ? '저장된 가사를 지우고 가사 없이 만들까요?' : '입력한 가사를 버리고 가사 없이 만들까요?', action: '가사 없이 만들기' }))
  const close = useMakeClose({
    requestRef: request, lyricsSubmittingRef: lyricsSubmitting, submitting, pending, visible, dirty, working, confirm, registerLeaveGuard, onCancel,
    onLeave: () => { if (alignmentFailure || fixingLyrics) onFinished(!gpuFailure); else onClose() }
  })
  const dismissible = !submitting && !pending
  const editor = lyricsMounted && <LyricsEditor api={api} song={song} busy={pending || submitting} submitBlocked={madeReason} reuseSavedForMake visible={visible && shownStep === 'lyrics'} onSaved={onSaved} beforeSave={async () => await saveSettings(true) !== null} onMake={start} onDraftChange={setLyricsDraft} onSubmittingChange={(value) => { lyricsSubmitting.current = value; setSubmitting(value) }} submitLabel="만들기" actionsTarget={lyricsActions} onStepChange={setLyricsStep} />
  const tastePanel = step !== 'progress' && !lyricsOnly && <TastePanel generateLock={processing ? TASTE_LOCKED : null} ref={taste} api={api} song={song} models={models} selectedModel={form.modelId} position={tastePlayhead.position} duration={tastePlayhead.duration} onBeforePlay={() => onBeforeTaste?.()} />
  const footer = running || waitingSound ? undefined : <MakeFooter step={step} first={first} failed={alignmentFailure ? { lyricsToFix: !gpuFailure } : null} rubyStep={lyricsStep === 'ruby'} busy={pending || submitting} modelsLoading={!models} modelsMissing={missing.length > 0} madeReason={madeReason} setLyricsActions={setLyricsActions}
    onClose={close} onEditLyrics={editLyrics} onRetry={() => void retry()} onLeaveFailed={() => onFinished(!gpuFailure)} onNext={() => void next()} onBack={() => setStep('settings')} onSkip={() => void withoutLyrics()} onRemake={() => void remakeSound()} />
  return <>
    {dialog}
    {lyricsPlace.keep(editor)}
    {tastePlace.keep(tastePanel)}
    <Modal open={visible} onClose={() => { if (dismissible) close() }} dismissible={dismissible} title={shownStep === 'lyrics' ? '가사 넣기' : first ? '만들기' : '다시 만들기'} widthPx={shownStep === 'lyrics' ? 960 : 680}
      footer={footer}>
      <div className="space-y-5 px-5 pb-5">
        {(localError || error) && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{localError ?? error} {localError?.includes('모델') && <Button appearance="link" color="inherit" onClick={onPrepare}>환경 설정</Button>}</p>}
        {soundShown && shownStep !== 'progress' && <SoundStatus state={sound} busy={pending || submitting} onCancel={onCancel} onRetry={() => void exclusive(async () => { await processSound() })} />}
        {shownStep === 'settings' && makeSettings({ song, models, modelsError, disabled: pending || submitting, onPrepare }, setup, choices)}
        {step !== 'progress' && tastePlace.show(tastePanel, shownStep !== 'settings')}
        {lyricsMounted && lyricsPlace.show(editor, shownStep !== 'lyrics')}
        {waitingSound && alignWait?.held && <AlignWaitLine phase={alignWait.phase} onResume={alignWait.resume} />}
        {shownStep === 'progress' && <SongJobProgress state={job} fallback={snapshot} onCancel={onCancel} onAlignmentHelp={onAlignmentHelp} />}
      </div>
    </Modal>
  </>
}
