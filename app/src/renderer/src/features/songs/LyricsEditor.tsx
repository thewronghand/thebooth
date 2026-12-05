import { Button, Checkbox, Select, Stepper, Textarea } from '@thewrong/ui'
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useConfirm } from '@/components/useConfirm'
import { CHECKBOX_CLASS_NAME } from '@/components/checkboxStyles'
import { errorMessage, type Api, type LyricsEditorState, type LyricsFormat, type ParsedLyrics, type Song } from '@/lib/api'
import { initialChoices, saveBody, type RubyChoice } from './lyricsEditorLogic'
import { RubyPreview } from './RubyPreview'
interface Props {
  api: Api; song: Song; busy: boolean; visible: boolean; onSaved: (song: Song) => void; onMake: () => Promise<void>; onDirtyChange?: (dirty: boolean) => void; onSubmittingChange?: (submitting: boolean) => void; beforeSave?: () => Promise<boolean>; submitLabel?: string; submitDisabled?: boolean; reuseSavedForMake?: boolean
  /** 단계 이동 버튼을 놓을 곳(모달 푸터). 없으면 본문 맨 아래에 둔다. */
  actionsTarget?: HTMLElement | null
  onStepChange?: (step: 'paste' | 'ruby') => void
}

function inputSignature(text: string, language: string, format: LyricsFormat, ruby: boolean): string {
  return JSON.stringify([text, language, format, ruby])
}

export function LyricsEditor({ api, song, busy, visible, onSaved, onMake, onDirtyChange, onSubmittingChange, beforeSave, submitLabel = '저장하고 정렬', submitDisabled = false, reuseSavedForMake = false, actionsTarget, onStepChange }: Props) {
  const [text, setText] = useState('')
  const [language, setLanguage] = useState(song.make_settings.lyrics_lang)
  const [format, setFormat] = useState<LyricsFormat>('auto')
  // 루비 처리는 옵트인 — 나무위키처럼 한자 뒤에 읽기가 섞인 가사를 붙였을 때만 켠다
  const [ruby, setRuby] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [parsed, setParsed] = useState<ParsedLyrics | null>(null)
  // 다시 나누는 동안(parsed=null)에도 루비 처리 체크가 사라져 포커스를 잃지 않게 마지막 형식을 기억한다
  const [lastFormat, setLastFormat] = useState<ParsedLyrics['format'] | null>(null)
  const [choices, setChoices] = useState<RubyChoice[]>([])
  const [savedSignature, setSavedSignature] = useState('')
  const [savedInput, setSavedInput] = useState<string | null>(null)
  const [step, setStep] = useState(0)
  const [onlyUncertain, setOnlyUncertain] = useState(true)
  // 한 번 손댄 블록은 확인이 끝나도 목록에 남겨 결과를 보고 되돌릴 수 있게 한다
  const [touched, setTouched] = useState<ReadonlySet<number>>(new Set())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pendingRequest = useRef(false)
  const restored = useRef<LyricsEditorState | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const clearRequest = useRef(false)
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()

  useEffect(() => { cancelConfirmation() }, [api, song.has_lyrics, text, language, format, busy, visible, cancelConfirmation])

  useEffect(() => {
    let active = true
    void api.getLyricsEditor(song.id).then((value) => {
      if (!active) return
      restored.current = value; setText(value.text); setLanguage(value.language); setFormat(value.format ?? 'auto'); setRuby(value.ruby === true); setSavedInput(inputSignature(value.text, value.language, value.format ?? 'auto', value.ruby === true)); setLoaded(true)
    }).catch((reason: unknown) => { if (active) setError(errorMessage(reason, '가사를 불러오지 못했습니다.')) })
    return () => { active = false }
  }, [api, song.id])
  useEffect(() => {
    if (!loaded) return
    let active = true
    const timer = window.setTimeout(() => {
      void api.parseLyrics(text, language, ruby, format).then((result) => {
        if (!active) return
        const sameInput = restored.current?.text === text && restored.current.language === language &&
          (restored.current.format ?? 'auto') === format && restored.current.ruby === ruby && result.ruby === ruby
        const previous = sameInput && restored.current?.blocks.length === result.blocks.length ? restored.current : undefined
        restored.current = null
        const next = initialChoices(result, previous)
        setParsed(result); setLastFormat(result.format); setChoices(next); setError(null)
        if (result.format === 'lines' && ruby) setRuby(false)
        if (sameInput && (previous || reuseSavedForMake)) setSavedSignature(JSON.stringify(saveBody(text, language, next, result.ruby, format)))
      }).catch((reason: unknown) => { if (active) setError(errorMessage(reason, '가사를 나누지 못했습니다.')) })
    }, 180)
    return () => { active = false; window.clearTimeout(timer) }
  }, [api, loaded, text, language, ruby, format, reuseSavedForMake])

  const valid = Boolean(parsed?.blocks.length && parsed.blocks.every((block) => !block.error) && choices.length === parsed.blocks.length)
  const rubyStep = parsed?.ruby === true
  const remaining = choices.reduce((sum, choice) => sum + choice.confirmed.filter((value) => !value).length, 0)
  const signature = JSON.stringify(saveBody(text, language, choices, rubyStep, format))
  const dirty = reuseSavedForMake ? inputSignature(text, language, format, ruby) !== savedInput || Boolean(savedSignature && signature !== savedSignature) : !valid || signature !== savedSignature
  const useSaved = reuseSavedForMake && loaded && song.has_lyrics && !dirty
  useEffect(() => { onDirtyChange?.(loaded && dirty && (Boolean(text.trim()) || song.has_lyrics)) }, [loaded, dirty, text, song.has_lyrics, onDirtyChange])
  useEffect(() => { onStepChange?.(step === 1 ? 'ruby' : 'paste') }, [step, onStepChange])

  async function fromFile(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    try {
      const value = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).replace(/^\uFEFF/, '')
      setParsed(null); setText(value); setStep(0); setError(null); setTouched(new Set())
    } catch { setError('파일을 UTF-8 텍스트로 읽지 못했습니다.') }
  }
  async function saveAndMake(): Promise<void> {
    if ((!useSaved && !valid) || pendingRequest.current || clearRequest.current || busy || submitDisabled) return
    pendingRequest.current = true; setPending(true); onSubmittingChange?.(true); setError(null)
    try {
      // 추정은 대부분 맞으므로 막지 않는다. 확인하지 않은 곳이 남았으면 한 번만 묻고 추정대로 쓴다.
      if (!useSaved && rubyStep && remaining > 0) {
        if (!await confirm({ title: '추정 그대로 쓰기', message: `확인하지 않은 루비 추정 ${remaining}곳을 그대로 쓸까요? 나중에 다시 고칠 수 있습니다.`, action: `그대로 쓰고 ${submitLabel}` })) return
        confirmAll()
      }
      if (beforeSave && !await beforeSave()) return
      if (!useSaved) {
        const body = saveBody(text, language, choices, rubyStep, format)
        const saved = await api.saveLyricsEditor(song.id, body)
        restored.current = null; setSavedSignature(JSON.stringify(body)); setSavedInput(inputSignature(body.text, body.language, body.format, body.ruby)); onSaved(saved)
      }
      await onMake()
    } catch (reason) { setError(errorMessage(reason, '가사를 저장하지 못했습니다.')) }
    finally { pendingRequest.current = false; setPending(false); onSubmittingChange?.(false) }
  }
  function confirmAll(): void {
    setChoices((previous) => previous.map((choice) => choice.confirmed.every(Boolean) ? choice : { ...choice, confirmed: choice.confirmed.map(() => true) }))
  }
  function updateChoice(index: number, choice: RubyChoice): void {
    setChoices((previous) => previous.map((item, i) => i === index ? choice : item))
    setTouched((previous) => new Set(previous).add(index))
  }
  async function clearLyrics(): Promise<void> {
    if (pendingRequest.current || busy || !visible || clearRequest.current) return
    clearRequest.current = true
    let started = false
    try {
      if (!await confirm({ title: '가사 지우기', message: '저장된 가사와 정렬 결과를 지울까요?', action: '지우기' })) return
      started = true; setPending(true); setError(null)
      const body = { text: '', language, ruby: false, format, blocks: [] }
      onSaved(await api.saveLyricsEditor(song.id, body)); restored.current = null; setSavedSignature(JSON.stringify(body)); setSavedInput(inputSignature(body.text, body.language, body.format, body.ruby))
    } catch (reason) { setError(errorMessage(reason, '가사를 지우지 못했습니다.')) }
    finally { clearRequest.current = false; if (started) setPending(false) }
  }

  const actions: ReactNode = !loaded ? null : step === 0
    ? <>{!text.trim() && song.has_lyrics && <Button variant="danger" appearance="outlined" disabled={busy || pending} onClick={() => void clearLyrics()}>저장된 가사 지우기</Button>}{useSaved && <Button disabled={busy || pending || submitDisabled} onClick={() => void saveAndMake()}>저장된 가사로 만들기</Button>}{rubyStep ? <Button disabled={!valid} onClick={() => setStep(1)}>다음 · 루비 확인</Button> : !useSaved && <Button disabled={!valid || busy || pending || submitDisabled} onClick={() => void saveAndMake()}>{submitLabel}</Button>}</>
    : <><Button variant="secondary" appearance="outlined" onClick={() => setStep(0)}>이전</Button><Button disabled={!valid || busy || pending || submitDisabled} onClick={() => void saveAndMake()}>{submitLabel}</Button></>
  return <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
    {dialog}
    <h2 className="text-xl font-bold">가사</h2>
    <Stepper aria-label="가사 편집 단계" currentStep={step} steps={[{ id: 'paste', label: '붙여넣기' }, { id: 'ruby', label: '루비 확인', skipped: !rubyStep }]} />
    {error && <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700" role="alert">{error}</p>}
    {!loaded ? <p className="text-sm text-slate-500">가사를 불러오는 중…</p> : step === 0 ? <>
      <div className="flex flex-wrap gap-4"><div className="w-full max-w-xs"><label htmlFor="lyrics-language" className="text-sm font-semibold">가사 언어</label><Select id="lyrics-language" variant="box" value={language} options={[{ value: 'ja', label: '일본어' }, { value: 'ko', label: '한국어' }, { value: 'en', label: '영어' }, { value: 'zh', label: '중국어' }]} onChange={(value) => { if (value !== language) { setParsed(null); setLanguage(value); if (value !== 'ja') { setRuby(false); setFormat('auto') } } }} /></div>
      {language === 'ja' && <div className="w-full max-w-xs"><label htmlFor="lyrics-format" className="text-sm font-semibold">가사 형식</label><Select id="lyrics-format" variant="box" value={format} options={[{ value: 'auto', label: '자동 판별' }, { value: 'three_line', label: '원문·발음·번역 세 줄' }, { value: 'lines', label: '한 줄이 한 블록' }]} onChange={(value) => { const next = value === 'three_line' || value === 'lines' ? value : 'auto'; if (next !== format) { setParsed(null); setFormat(next); if (next === 'lines') setRuby(false) } }} /></div>}</div>
      <div className="grid gap-4 lg:grid-cols-2"><div className="space-y-2"><label htmlFor="lyrics-text" className="block text-sm font-semibold">가사 붙여넣기</label><Textarea id="lyrics-text" className="min-h-80" resize value={text} maxLength={200000} onChange={(event) => { setParsed(null); setText(event.target.value) }} placeholder={language === 'ja' && format !== 'lines' ? '원문, 발음, 선택 번역을 차례로 입력하고 블록 사이는 빈 줄로 구분하세요.' : '가사를 그대로 붙여넣으세요. 한 줄이 화면의 한 블록이 됩니다.'} /><input ref={input} type="file" accept=".txt,text/plain" className="sr-only" aria-label="가사 텍스트 파일" onChange={(event) => void fromFile(event)} /><Button size="small" variant="secondary" appearance="outlined" onClick={() => input.current?.click()}>파일에서 불러오기</Button></div>
        <div className="space-y-3"><h3 className="text-sm font-semibold">나눈 결과</h3>{parsed ? <><p className="text-sm text-slate-600">{parsed.blocks.length}블록 · {format === 'auto' ? '자동: ' : ''}{parsed.format === 'three_line' ? '원문·발음·번역 세 줄 형식' : '한 줄이 한 블록'} · 섹션 {parsed.removed_sections}개, 각주 {parsed.removed_notes}개 제거</p><div className="max-h-96 space-y-2 overflow-y-auto">{parsed.blocks.map((block) => <article key={block.number} className="rounded-lg bg-slate-50 p-3 text-sm"><strong>{block.number}번째 블록</strong>{block.error && <p className="text-rose-700">{block.error}</p>}<p className="mt-1 break-words">{block.original}</p><p className="break-words text-slate-600">{block.pronunciation}</p>{block.translation && <p className="break-words text-slate-500">{block.translation}</p>}</article>)}</div></> : <p className="text-sm text-slate-500">입력 내용을 확인하는 중…</p>}</div></div>
      {language === 'ja' && (parsed?.format ?? lastFormat) === 'three_line' && <label className="flex items-start gap-2 text-sm"><Checkbox.Line size={20} className={`mt-1 ${CHECKBOX_CLASS_NAME}`} checked={ruby} onChange={(event) => { setParsed(null); setRuby(event.target.checked) }} /><span><span className="font-semibold">루비 처리</span><span className="block text-slate-600">나무위키처럼 한자 뒤에 읽기(후리가나)가 섞여 붙은 가사일 때 켜세요. 다음 단계에서 루비를 확인합니다.</span></span></label>}
    </> : <>
      <p className="text-sm text-slate-600">한자 뒤 가나를 눌러 루비와 가사의 경계를 정하세요. 점선은 추정이라 틀린 곳만 고치면 됩니다. 확인하지 않은 추정은 그대로 씁니다.</p>
      <div className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-2 text-sm"><Checkbox.Line size={20} className={CHECKBOX_CLASS_NAME} checked={onlyUncertain} onChange={(event) => setOnlyUncertain(event.target.checked)} />확인 필요만 보기</label><p className="text-sm text-slate-600">확인 필요 {remaining}곳</p>{remaining > 0 && <Button size="small" variant="secondary" appearance="outlined" onClick={confirmAll}>추정대로 전부 확정</Button>}</div>
      <div className="space-y-3">{parsed?.blocks.map((block, index) => choices[index] && (!onlyUncertain || touched.has(index) || choices[index].confirmed.some((value) => !value)) ? <RubyPreview key={block.number} block={block} choice={choices[index]} onChange={(choice) => updateChoice(index, choice)} /> : null)}{onlyUncertain && remaining === 0 && <p className="text-sm text-slate-600">확인이 필요한 곳이 없습니다. 전체를 보려면 체크를 해제하세요.</p>}</div>
    </>}
    {actionsTarget ? visible && createPortal(actions, actionsTarget) : <div className="flex flex-wrap gap-2">{actions}</div>}
  </section>
}
