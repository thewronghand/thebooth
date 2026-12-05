import { Button, Checkbox, Modal, Radio, Select, Stepper, type SelectOption } from '@thewrong/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CHECKBOX_CLASS_NAME } from '@/components/checkboxStyles'
import { useChoice } from '@/components/useChoice'
import { useConfirm } from '@/components/useConfirm'
import { useRunningCloseToast } from '@/components/runningCloseToast'
import { ModelDetails, modelFacts } from '@/features/prepare/ModelDetails'
import { LyricsEditor } from '@/features/songs/LyricsEditor'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { initialSetup } from '@/features/songs/songSetup'
import { errorMessage, type Api, type JobSnapshot, type Model, type Song } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import type { LeaveDecision, LeaveGuardRegistration, LeaveReason, RegisterLeaveGuard } from './leaveGuards'
import { TastePanel } from './TastePanel'

const karaoke = 'melband-roformer-karaoke'
// FCPE는 패키지에 들어 있어 manifest에 없다(설명은 측정 기록 근거)
const FCPE_HINT = '기본 추출기예요. 가볍고 따로 받을 것이 없지만, 잔향·반주가 남은 쉬는 구간도 음으로 잡는 경향이 있어요.'

interface Props {
  api: Api
  song: Song
  models: Model[] | null
  modelsError?: string | null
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
  /** 맛보기 기본 구간: 편집기 재생 위치와 곡 길이(모르면 0). */
  playhead?: { position: number; duration: number }
  onBeforeTaste?: () => void
  onModelsChanged?: () => unknown
  /** 편집기 떠나기 확인 체인에 저장 안 한 가사 확인을 등록한다. 등록하면 "시작 화면으로"의 가사 확인은 체인이 한다. */
  registerLeaveGuard?: RegisterLeaveGuard
}

export function MakeModal({ api, song, models, modelsError, visible, mandatory, pending, error, snapshot, job, onSaved, onUpdate, onMake, onCancel, onClose, onBack, onPrepare, onFinished, playhead, onBeforeTaste, onModelsChanged, registerLeaveGuard }: Props) {
  const [form, setForm] = useState(() => initialSetup(song))
  const [previousModel, setPreviousModel] = useState(form.modelId === karaoke ? 'htdemucs' : form.modelId)
  const [step, setStep] = useState<'settings' | 'lyrics' | 'progress'>(() => song.job?.kind === 'make' ? 'progress' : 'settings')
  const [lyricsMounted, setLyricsMounted] = useState(false)
  // 가사 단계의 이동 버튼은 모달 푸터에 둔다(블록이 많아도 스크롤하지 않고 넘어가게)
  const [lyricsActions, setLyricsActions] = useState<HTMLDivElement | null>(null)
  const [lyricsStep, setLyricsStep] = useState<'paste' | 'ruby'>('paste')
  const [dirty, setDirty] = useState(false)
  const [localError, setLocalError] = useState<string | null>(() => {
    const last = song.last_job
    if (!mandatory || song.job?.kind === 'make' || last?.kind !== 'make') return null
    if (last.status === 'failed') return last.error ?? '만들기에 실패했습니다.'
    return last.status === 'cancelled' ? '만들기가 취소되었습니다.' : null
  })
  const [alignmentFailure, setAlignmentFailure] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [tasteStop, setTasteStop] = useState(0)
  const [tastePlayhead] = useState(() => playhead ?? { position: 0, duration: 0 })
  const request = useRef(false)
  const lyricsSubmitting = useRef(false)
  const priorJob = useRef<string | null>(song.job?.kind === 'make' ? null : song.last_job?.id ?? null)
  const handled = useRef(new Set<string>())
  // 준비 화면으로 잠시 이동해도 가사 입력을 보관한다.
  const [editorHost] = useState(() => typeof document === 'undefined' ? null : document.createElement('div'))
  const editorParking = useRef<HTMLDivElement>(null)
  const placeEditor = useCallback((target: HTMLDivElement | null) => {
    if (editorHost) (target ?? editorParking.current)?.appendChild(editorHost)
  }, [editorHost])
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()
  const { choose: chooseRunning, dialog: runningDialog } = useChoice<'leave' | 'cancel-job'>()
  // 떠나기 확인에서 "만들기 취소하고 이동"을 골랐는지. 체인이 모두 승인한 뒤(onLeave)에만 취소를 요청한다.
  const cancelJobOnLeave = useRef(false)
  const running = step === 'progress' && !alignmentFailure
  // 만들기가 끝나면(또는 모달이 사라지면) 닫기 경고 토스트도 닫는다
  const warnCloseWhileRunning = useRunningCloseToast(running && song.job?.kind === 'make')
  const settingsChanged = form.modelId !== song.make_settings.model_id || form.pitchExtractor !== song.make_settings.pitch_extractor
  const needsWork = song.status.separation !== 'ready' || song.status.notes !== 'ready' || (song.has_lyrics && song.status.alignment !== 'ready')
  const unchanged = !needsWork && !settingsChanged && !dirty
  const skipBlocked = !needsWork && !settingsChanged && !song.has_lyrics
  const targetState = JSON.stringify([song.has_lyrics, song.lyrics_revision, song.status, song.make_settings, song.job?.job_id, form.modelId, form.pitchExtractor])
  useEffect(() => { if (!visible || pending) cancelConfirmation() }, [visible, pending, cancelConfirmation])
  useEffect(() => { cancelConfirmation() }, [api, song.id, targetState, dirty, step, cancelConfirmation])
  useEffect(() => {
    if (!running || !snapshot || snapshot.kind !== 'make' || !isTerminal(snapshot.status) || snapshot.id === priorJob.current || song.last_job?.id !== snapshot.id || handled.current.has(snapshot.id)) return
    handled.current.add(snapshot.id)
    if (snapshot.status === 'done') {
      onFinished(Boolean(song.alignment_issues?.failed_blocks?.some((number) => !song.alignment_issues?.resolved_blocks?.includes(number))))
    } else if (snapshot.status === 'failed' && song.status.separation === 'ready' && song.status.notes === 'ready' && (snapshot.detail?.kind === 'alignment' || song.has_lyrics)) {
      // 분리·음표가 끝났는데 실패했다면 정렬 단계 실패로 본다(정렬기 일반 예외는 detail이 없다).
      // 한계: 다시 만들 때 앞 단계가 이미 ready면 원곡 불러오기 실패도 여기로 온다 — 오류 문구는 그대로 보이고 편집기는 기존 결과로 열린다.
      // 작업 스트림의 종료 상태를 모달 단계에 반영한다.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAlignmentFailure(true)
    } else {
      setLocalError(snapshot.error ?? (snapshot.status === 'cancelled' ? '만들기가 취소되었습니다.' : '만들기에 실패했습니다.'))
      setStep('settings')
    }
  }, [running, snapshot, song, onFinished])
  const available = (id: string) => models?.some((model) => model.id === id && model.installed && model.supported) ?? false
  const separators = models?.filter((model) => model.purpose === 'vocal-separation') ?? []
  const options: SelectOption[] = separators.map((model) => ({ value: model.id, label: `${model.id}${!model.installed ? ' (미설치)' : !model.supported ? ' (지원하지 않음)' : ''}`, disabled: !model.installed || !model.supported }))
  if (!separators.some((model) => model.id === form.modelId)) options.unshift({ value: form.modelId, label: `${form.modelId} (목록 확인 중)`, disabled: true })
  const selectedModel = separators.find((model) => model.id === form.modelId)
  const rmvpe = models?.find((model) => model.id === 'rmvpe')
  const missing = [!available(form.modelId) && form.modelId, form.pitchExtractor === 'rmvpe' && !available('rmvpe') && 'rmvpe'].filter((value): value is string => Boolean(value))
  async function saveSettings(withLyrics: boolean): Promise<boolean> {
    if (!models || missing.length || (withLyrics && !available('whisper-large-v3'))) {
      setLocalError('필요한 모델을 준비 화면에서 받아 주세요.')
      return false
    }
    setLocalError(null)
    return Boolean(await onUpdate({ model_id: form.modelId, pitch_extractor: form.pitchExtractor }))
  }
  async function start(): Promise<void> {
    priorJob.current = song.last_job?.id ?? null
    setTasteStop((value) => value + 1)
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
      setDirty(false)
      await start()
    } finally { request.current = false; setSubmitting(false) }
  }
  /**
   * 떠나기 확인 체인용: 제출·요청 중이면 이유를 알려 막는다. 만들기가 도는 중이면 진행 중 안내(닫기 경고 토스트와 같은 선택)를
   * 먼저 묻고, 그다음 저장 안 한 가사를 묻는다. 부수효과(만들기 취소)는 onLeave로 미룬다.
   * 창 닫기·종료(close)면 앱이 끝나 만들기가 중단되므로 그렇게 알리고 버튼도 "닫기"로 말한다.
   */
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
    // "시작 화면으로" 버튼(leave)이 request를 잡은 채로 체인을 부르므로 request는 보지 않는다. 겹친 확인은 useConfirm이 거절(false)한다.
    return !dirty || await confirm({ title: '만들기 닫기', message: `저장하지 않은 가사가 있습니다. 버리고 ${close ? '닫을까요?' : '이동할까요?'}`, action: close ? '버리고 닫기' : '버리고 이동' })
  }
  function leftWithChain(): void {
    if (!cancelJobOnLeave.current) return
    cancelJobOnLeave.current = false
    onCancel()
  }
  const leaveGuard = useRef(confirmLeave)
  const leftGuard = useRef(leftWithChain)
  const flushGuard = useRef(async (): Promise<string | null> => null)
  // confirmLeave가 blocked로 막는 조건과 같다(가사 제출·요청 처리 중).
  const busyGuard = useRef((): boolean => false)
  useEffect(() => {
    leaveGuard.current = confirmLeave; leftGuard.current = leftWithChain
    busyGuard.current = () => lyricsSubmitting.current || submitting || pending
    flushGuard.current = async () => dirty ? '만들기 창에서 저장하지 않은 가사는 프로젝트 파일에 들어가지 않았어요.' : null
  })
  // 저장 안 한 가사가 있는지. 바뀌면 체인에 알려 App이 창 닫기·종료 가로채기에 반영한다.
  const dirtyRef = useRef(dirty)
  const registration = useRef<LeaveGuardRegistration | null>(null)
  useEffect(() => {
    const registered = registerLeaveGuard?.({ ask: (reason) => leaveGuard.current(reason), onLeave: () => leftGuard.current(), beforeSave: () => flushGuard.current(), unsaved: () => dirtyRef.current, busy: () => busyGuard.current() }) ?? null
    registration.current = registered
    return () => { registered?.(); registration.current = null }
  }, [registerLeaveGuard])
  useEffect(() => { dirtyRef.current = dirty; registration.current?.changed() }, [dirty])
  async function leave(back: boolean): Promise<void> {
    if (request.current || lyricsSubmitting.current || submitting || pending || !visible) return
    // 체인이 있으면 시작 화면으로 갈 때의 진행 중 안내·가사 확인은 체인(confirmLeave)이 한다(두 번 묻지 않게).
    if (back && registerLeaveGuard) { onBack(); return }
    request.current = true
    try {
      if (dirty && !await confirm({ title: '만들기 닫기', message: `저장하지 않은 가사가 있습니다. ${back ? '시작 화면으로 돌아갈까요?' : '닫을까요?'}`, action: back ? '시작 화면으로' : '닫기' })) return
      const close = () => { if (back) onBack(); else if (alignmentFailure) onFinished(true); else onClose() }
      // 만들기가 도는 중에 닫으면 한 번 알린다(작업은 계속된다)
      if (running && song.job?.kind === 'make') { warnCloseWhileRunning({ label: '만들기', onClose: close, onCancelJob: onCancel }); return }
      close()
    } finally { request.current = false }
  }
  const dismissible = (!mandatory || alignmentFailure) && !submitting && !pending
  const editor = lyricsMounted && <LyricsEditor api={api} song={song} busy={pending} submitDisabled={unchanged} reuseSavedForMake visible={visible && step === 'lyrics'} onSaved={onSaved} beforeSave={() => saveSettings(true)} onMake={start} onDirtyChange={setDirty} onSubmittingChange={(value) => { lyricsSubmitting.current = value; setSubmitting(value) }} submitLabel="만들기" actionsTarget={lyricsActions} onStepChange={setLyricsStep} />
  return <>
    {dialog}
    {runningDialog}
    <div ref={editorParking} hidden />
    {editor && editorHost && createPortal(editor, editorHost)}
    <Modal isOpen={visible} onClose={() => { if (dismissible) void leave(false) }} dismissible={dismissible} title={mandatory ? '만들기' : '다시 만들기'} widthPx={step === 'lyrics' ? 960 : 680}
      footer={<div className="flex justify-between gap-2 border-t p-4">{mandatory ? <Button variant="secondary" appearance="outlined" disabled={pending || submitting} onClick={() => void leave(true)}>시작 화면으로</Button> : <Button variant="secondary" appearance="outlined" disabled={pending || submitting} onClick={() => void leave(false)}>닫기</Button>}<div className="flex gap-2">{alignmentFailure && <Button onClick={() => onFinished(true)}>편집기로</Button>}{step === 'settings' && <Button disabled={!models || Boolean(missing.length) || pending || submitting} onClick={() => { setLyricsMounted(true); setStep('lyrics') }}>다음</Button>}{step === 'lyrics' && <>{lyricsStep === 'paste' && <Button variant="secondary" appearance="outlined" disabled={pending || submitting} onClick={() => setStep('settings')}>이전</Button>}<Button variant="secondary" appearance="outlined" disabled={pending || submitting || skipBlocked} onClick={() => void withoutLyrics()}>가사 없이 만들기</Button><div ref={setLyricsActions} className="flex gap-2" /></>}</div></div>}>
      <div className="space-y-5 px-5 pb-5">
        <Stepper aria-label="만들기 단계" currentStep={step === 'settings' ? 0 : step === 'lyrics' ? 1 : 2} steps={[{ id: 'settings', label: '설정' }, { id: 'lyrics', label: '가사(선택)' }, { id: 'progress', label: '만들기' }]} />
        {(localError || error) && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{localError ?? error} {localError?.includes('모델') && <Button appearance="link" color="inherit" onClick={onPrepare}>준비 화면</Button>}</p>}
        {step !== 'progress' && unchanged && <p className="text-sm text-slate-600">이미 이 설정으로 만들어져 있습니다.</p>}
        {step === 'settings' && <fieldset disabled={pending} className="space-y-5">
          <p className="break-all text-sm text-slate-600">원곡: {song.source?.original_name ?? '없음'}</p>
          <Select id="make-model" variant="box" label="분리 모델" labelOption="sustain" value={form.modelId} disabled={!models || form.modelId === karaoke} options={options} onChange={(value) => { if (value !== karaoke) setPreviousModel(value); setForm((current) => ({ ...current, modelId: value })) }} />
          <label className="flex items-center gap-2 text-sm"><Checkbox.Line size={20} className={CHECKBOX_CLASS_NAME} checked={form.modelId === karaoke} onChange={(event) => { if (event.target.checked) setPreviousModel(form.modelId); setForm((current) => ({ ...current, modelId: event.target.checked ? karaoke : previousModel })) }} />가라오케 모드</label><p className="text-xs text-slate-500">가라오케 모드는 리드 보컬만 빼고 코러스는 남깁니다.</p>
          {selectedModel && <div className="rounded-lg bg-slate-50 p-3 text-sm"><p className="text-slate-700">{selectedModel.description} <span className="text-xs text-slate-500">({modelFacts(selectedModel)})</span></p><ModelDetails model={selectedModel} /></div>}
          <details className="rounded-xl border p-4"><summary className="cursor-pointer text-sm font-semibold">고급 · 음높이 추출기</summary><fieldset className="mt-3"><legend className="sr-only">음높이 추출기</legend><Radio.Group className="flex gap-4"><Radio.Item name="make-extractor" value="fcpe" checked={form.pitchExtractor === 'fcpe'} onChange={() => setForm((current) => ({ ...current, pitchExtractor: 'fcpe' }))}>FCPE</Radio.Item><Radio.Item name="make-extractor" value="rmvpe" checked={form.pitchExtractor === 'rmvpe'} disabled={!available('rmvpe')} onChange={() => setForm((current) => ({ ...current, pitchExtractor: 'rmvpe' }))}>RMVPE{!available('rmvpe') && ' (미설치)'}</Radio.Item></Radio.Group><p className="mt-2 text-xs text-slate-600">{form.pitchExtractor === 'rmvpe' ? rmvpe?.description : FCPE_HINT}</p>{form.pitchExtractor === 'rmvpe' && rmvpe && <ModelDetails model={rmvpe} />}<p className="mt-1 text-xs text-slate-500">음높이 추출기는 멜로디 가이드 음표를 만들 때 써요.</p></fieldset></details>
          {(modelsError || !models || missing.length > 0) && <p className="rounded-lg bg-amber-50 p-3 text-sm" role={modelsError ? 'alert' : undefined}>{modelsError ?? (models ? `필요한 모델: ${missing.join(', ')}` : '모델 상태를 확인하는 중입니다.')} <Button appearance="link" color="inherit" onClick={onPrepare}>준비 화면</Button></p>}
        </fieldset>}
        {step !== 'progress' && <div hidden={step !== 'settings'}><TastePanel api={api} song={song} models={models} selectedModel={form.modelId} position={tastePlayhead.position} duration={tastePlayhead.duration} active={visible && step === 'settings'} stopToken={tasteStop} onBeforePlay={() => onBeforeTaste?.()} onModelsChanged={() => onModelsChanged?.()} /></div>}
        {lyricsMounted && <div ref={placeEditor} hidden={step !== 'lyrics'}>{editorHost ? null : editor}</div>}
        {step === 'progress' && <SongJobProgress state={job} fallback={snapshot} onCancel={onCancel} />}
      </div>
    </Modal>
  </>
}
