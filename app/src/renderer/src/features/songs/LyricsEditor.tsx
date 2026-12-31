import { Button, Checkbox, Select, Textarea, type SelectOption } from '@thewrong/ui'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { InfoTip } from '@/components/InfoTip'
import { ReasonButton } from '@/components/ReasonButton'
import { useConfirm } from '@/components/useConfirm'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type Api, type LyricsEditorState, type LyricsFormat, type ParsedLyrics, type Song } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import { timeout } from '@/lib/scheduler'
import { IconAction } from './IconAction'
import { initialChoices, saveBody, type RubyChoice } from './lyricsEditorLogic'
import { RubyHowTo } from './RubyHowTo'
import { RubyPreview } from './RubyPreview'

export const LYRICS_LANGUAGES: SelectOption[] = [{ value: 'ko', label: '한국어' }, { value: 'en', label: '영어' }, { value: 'ja', label: '일본어' }]
// 외부 제약: @thewrong/ui Tooltip은 ReactNode 내용을 여러 줄(최대 20rem)로 그린다.
export const RUBY_HINTS = ['일본어 가사 입력 시 후리가나 표시 지원', '가사 정렬 후 루비 처리 확인 및 수정 가능'] as const
export const RUBY_HINT: ReactNode = <ul className="list-disc space-y-0.5 pl-4">{RUBY_HINTS.map((hint) => <li key={hint}>{hint}</li>)}</ul>
interface Props {
  api: Api; song: Song; busy: boolean; visible: boolean; onSaved: (song: Song) => void; onMake: () => Promise<void>; onDraftChange?: (draft: LyricsDraftStatus) => void; onSubmittingChange?: (submitting: boolean) => void; beforeSave?: () => Promise<boolean>; submitLabel?: string; submitBlocked?: string | null; reuseSavedForMake?: boolean
  actionsTarget?: HTMLElement | null
  onStepChange?: (step: 'paste' | 'ruby') => void
}

function inputSignature(text: string, language: string, format: LyricsFormat, ruby: boolean): string {
  return JSON.stringify([text, language, format, ruby])
}

interface Draft {
  text: string; language: string; format: LyricsFormat
  ruby: boolean
  loaded: boolean; parsed: ParsedLyrics | null; choices: RubyChoice[]
  savedSignature: string; savedInput: string | null
}

function draftState(draft: Draft, reuseSavedForMake: boolean) {
  const { text, language, format, ruby, parsed, choices, savedSignature, savedInput } = draft
  const valid = Boolean(parsed?.blocks.length && parsed.blocks.every((block) => !block.error) && choices.length === parsed.blocks.length)
  const rubyStep = parsed?.ruby === true
  const signature = JSON.stringify(saveBody(text, language, choices, rubyStep, format))
  const dirty = reuseSavedForMake ? inputSignature(text, language, format, ruby) !== savedInput || Boolean(savedSignature && signature !== savedSignature) : !valid || signature !== savedSignature
  return { valid, rubyStep, dirty }
}

export interface LyricsDraftStatus { edited: boolean; empty: boolean }
export const CLEAN_LYRICS_DRAFT: LyricsDraftStatus = { edited: false, empty: true }
export function sameLyricsDraft(a: LyricsDraftStatus, b: LyricsDraftStatus): boolean {
  return a.edited === b.edited && a.empty === b.empty
}
export function lyricsUnsaved(draft: LyricsDraftStatus, hasLyrics: boolean): boolean {
  return draft.edited && (!draft.empty || hasLyrics)
}

export function LyricsEditor({ api, song, busy, visible, onSaved, onMake, onDraftChange, onSubmittingChange, beforeSave, submitLabel = '저장하고 정렬', submitBlocked = null, reuseSavedForMake = false, actionsTarget, onStepChange }: Props) {
  const [draft, setDraft] = useState<Draft>(() => ({ text: '', language: song.make_settings.lyrics_lang, format: 'auto', ruby: false, loaded: false, parsed: null, choices: [], savedSignature: '', savedInput: null }))
  const { text, language, format, ruby, loaded, parsed, choices } = draft
  const [preview, setPreview] = useState<ParsedLyrics | null>(null)
  const [editedGroups, setEditedGroups] = useState<ReadonlyMap<number, ReadonlySet<number>>>(new Map())
  const [step, setStep] = useState(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pendingRequest = useRef(false)
  const restored = useRef<LyricsEditorState | null>(null)
  const loadedSong = useRef<string | null>(null)
  const parsedInput = useRef<string | null>(null)
  const clearRequest = useRef(false)
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()
  const draftRef = useRef(draft)
  const reported = useRef({ status: CLEAN_LYRICS_DRAFT, text: '' })
  const notify = useLatestRef({ onDraftChange, reuseSavedForMake, choicesEdited: editedGroups.size > 0 })
  const update = useCallback((patch: Partial<Draft> | ((old: Draft) => Partial<Draft>)) => {
    const old = draftRef.current
    const next = { ...old, ...(typeof patch === 'function' ? patch(old) : patch) }
    draftRef.current = next
    setDraft(next)
    const status = { edited: next.loaded && draftState(next, notify.current.reuseSavedForMake).dirty, empty: !next.text.trim() }
    if (sameLyricsDraft(status, reported.current.status) && next.text === reported.current.text) return
    reported.current = { status, text: next.text }
    notify.current.onDraftChange?.(status)
  }, [notify])

  useAbortableEffect((signal) => { signal.addEventListener('abort', cancelConfirmation) }, [api, song.has_lyrics, text, language, format, busy, visible, cancelConfirmation])

  useAbortableEffect((signal) => {
    const keepsEdits = () => loadedSong.current === song.id && (notify.current.choicesEdited || draftState(draftRef.current, true).dirty)
    if (keepsEdits()) return
    void api.getLyricsEditor(song.id).then((value) => {
      if (signal.aborted || keepsEdits()) return
      if (loadedSong.current !== song.id) parsedInput.current = null
      loadedSong.current = song.id
      restored.current = value
      update({ text: value.text, language: value.language, format: value.format ?? 'auto', ruby: value.ruby === true, savedInput: inputSignature(value.text, value.language, value.format ?? 'auto', value.ruby === true), loaded: true })
    }).catch((reason: unknown) => { if (!signal.aborted) setError(errorMessage(reason, '가사를 불러오지 못했습니다.')) })
  }, [api, song.id, notify, update])
  useAbortableEffect((signal) => {
    const input = inputSignature(text, language, format, ruby)
    if (!loaded || (draftRef.current.parsed && parsedInput.current === input)) return
    timeout(() => {
      void api.parseLyrics(text, language, ruby, format).then((result) => {
        if (signal.aborted) return
        const sameInput = restored.current?.text === text && restored.current.language === language &&
          (restored.current.format ?? 'auto') === format && restored.current.ruby === ruby && result.ruby === ruby
        const previous = sameInput && restored.current?.blocks.length === result.blocks.length ? restored.current : undefined
        restored.current = null; parsedInput.current = input
        const next = initialChoices(result, previous)
        setPreview(result); setEditedGroups(new Map()); setError(null)
        update({
          parsed: result, choices: next,
          ...(result.format === 'lines' && ruby ? { ruby: false } : {}),
          ...(sameInput && (previous || reuseSavedForMake) ? { savedSignature: JSON.stringify(saveBody(text, language, next, result.ruby, format)) } : {})
        })
      }).catch((reason: unknown) => { if (!signal.aborted) setError(errorMessage(reason, '가사를 나누지 못했습니다.')) })
    }, 180, signal)
  }, [api, loaded, text, language, ruby, format, reuseSavedForMake, update])

  const { valid, rubyStep, dirty } = draftState(draft, reuseSavedForMake)
  const blockCount = preview?.blocks.length ?? 0
  const rubyNext = parsed ? rubyStep : ruby && preview?.ruby === true
  const onlyRemoved = Boolean(preview && (preview.removed_sections || preview.removed_notes))
  const useSaved = reuseSavedForMake && loaded && song.has_lyrics && !dirty

  function goToStep(next: 0 | 1): void {
    setStep(next)
    onStepChange?.(next === 1 ? 'ruby' : 'paste')
  }
  async function fromFile(): Promise<void> {
    try {
      const path = await bridge().openFile({ title: '가사 파일 선택', filters: [{ name: '텍스트 파일', extensions: ['txt'] }] })
      if (!path) return
      const { text: value } = await api.readLyricsFile(path)
      update({ parsed: null, text: value }); goToStep(0); setError(null)
    } catch (reason) { setError(errorMessage(reason, '가사 파일을 읽지 못했습니다.')) }
  }
  async function saveAndMake(): Promise<void> {
    if ((!useSaved && !valid) || pendingRequest.current || clearRequest.current || busy || submitBlocked !== null) return
    pendingRequest.current = true; setPending(true); onSubmittingChange?.(true); setError(null)
    try {
      if (beforeSave && !await beforeSave()) return
      if (!useSaved) {
        const body = saveBody(text, language, choices, rubyStep, format)
        const saved = await api.saveLyricsEditor(song.id, body)
        restored.current = null; update({ savedSignature: JSON.stringify(body), savedInput: inputSignature(body.text, body.language, body.format, body.ruby) }); onSaved(saved)
      }
      await onMake()
    } catch (reason) { setError(errorMessage(reason, '가사를 저장하지 못했습니다.')) }
    finally { pendingRequest.current = false; setPending(false); onSubmittingChange?.(false) }
  }
  function updateChoice(index: number, choice: RubyChoice, group: number): void {
    update((old) => ({ choices: old.choices.map((item, i) => i === index ? choice : item) }))
    setEditedGroups((previous) => new Map(previous).set(index, new Set(previous.get(index)).add(group)))
  }
  async function clearLyrics(): Promise<void> {
    if (pendingRequest.current || busy || !visible || clearRequest.current) return
    clearRequest.current = true
    let started = false
    try {
      if (!await confirm({ title: '가사 지우기', message: '저장된 가사와 정렬 결과를 지울까요?', action: '지우기' })) return
      started = true; setPending(true); setError(null)
      const body = { text: '', language, ruby: false, format, blocks: [] }
      onSaved(await api.saveLyricsEditor(song.id, body)); restored.current = null; update({ savedSignature: JSON.stringify(body), savedInput: inputSignature(body.text, body.language, body.format, body.ruby) })
    } catch (reason) { setError(errorMessage(reason, '가사를 지우지 못했습니다.')) }
    finally { clearRequest.current = false; if (started) setPending(false) }
  }

  const actions: ReactNode = !loaded ? null : step === 0
    ? <>{!text.trim() && song.has_lyrics && <Button variant="danger" appearance="outlined" disabled={busy || pending} onClick={() => void clearLyrics()}>저장된 가사 지우기</Button>}{useSaved && <ReasonButton disabled={busy || pending || submitBlocked !== null} reason={submitBlocked} onClick={() => void saveAndMake()}>저장된 가사로 만들기</ReasonButton>}{rubyNext ? <Button disabled={!valid} onClick={() => goToStep(1)}>다음</Button> : !useSaved && <ReasonButton disabled={!valid || busy || pending || submitBlocked !== null} reason={submitBlocked} onClick={() => void saveAndMake()}>{submitLabel}</ReasonButton>}</>
    : <><Button variant="secondary" appearance="outlined" onClick={() => goToStep(0)}>이전</Button><ReasonButton disabled={!valid || busy || pending || submitBlocked !== null} reason={submitBlocked} onClick={() => void saveAndMake()}>{submitLabel}</ReasonButton></>
  return <section className="space-y-5 rounded-2xl border border-slate-200 bg-surface p-6">
    {dialog}
    {error && <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700" role="alert">{error}</p>}
    {!loaded ? <p className="text-sm text-slate-500">가사를 불러오는 중…</p> : step === 0 ? <>
      <div className="flex flex-wrap items-end gap-4"><Select id="lyrics-language" variant="box" label="언어" labelMode="floating" containerProps={{ className: 'w-full max-w-xs' }} value={language} options={LYRICS_LANGUAGES} onValueChange={(value) => { if (value !== language) update({ parsed: null, language: value, ...(value !== 'ja' ? { ruby: false, format: 'auto' as const } : {}) }) }} />
      {language === 'ja' && <Select id="lyrics-format" variant="box" label="형식" labelMode="floating" containerProps={{ className: 'w-full max-w-xs' }} value={format} options={[{ value: 'auto', label: '자동 판별' }, { value: 'three_line', label: '원문·발음·번역 세 줄' }, { value: 'lines', label: '한 줄이 한 블록' }]} onValueChange={(value) => { const next = value === 'three_line' || value === 'lines' ? value : 'auto'; if (next !== format) update({ parsed: null, format: next, ...(next === 'lines' ? { ruby: false } : {}) }) }} />}
      {language === 'ja' && preview?.format === 'three_line' && <div data-ruby-option className="flex h-control-medium items-center gap-1.5 text-sm">
        <label className="flex items-center gap-2"><Checkbox.Line size={20} checked={ruby} onChange={(event) => update({ parsed: null, ruby: event.target.checked })} />루비 처리</label>
        <InfoTip label="루비 처리 설명" description={RUBY_HINT} />
      </div>}</div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-2"><div className="flex h-control-mini items-center justify-between"><label htmlFor="lyrics-text" className="text-sm font-semibold">입력</label><IconAction label="파일에서 불러오기" icon="open" compact onClick={() => void fromFile()} /></div><Textarea id="lyrics-text" className="min-h-80" resize value={text} maxLength={200000} onChange={(event) => update({ parsed: null, text: event.target.value })} placeholder={language === 'ja' && format !== 'lines' ? '원문, 발음, 선택 번역을 차례로 입력하고 블록 사이는 빈 줄로 구분하세요.' : '가사를 그대로 붙여넣으세요. 한 줄이 화면의 한 블록이 됩니다.'} /></div>
        <div className="flex flex-col gap-2"><div className="flex h-control-mini items-center justify-between"><h3 className="text-sm font-semibold">미리보기</h3>{blockCount > 0 && <p className="text-sm text-slate-600">총 {blockCount}개</p>}</div>
          <div className="relative min-h-80 flex-1 rounded-control-medium border border-border-subtle"><div data-lyrics-preview className={`ui-scrollbar absolute inset-0 space-y-2 overflow-y-auto p-2 [scrollbar-gutter:stable] ${error && !parsed ? 'opacity-50' : ''}`}>{preview && (blockCount ? preview.blocks.map((block) => <article key={block.number} className="rounded-lg bg-slate-50 p-3 text-sm"><strong>{block.number}</strong>{block.error && <p className="text-rose-700">{block.error}</p>}<p className="mt-1 break-words">{block.original}</p><p className="break-words text-slate-600">{block.pronunciation}</p>{block.translation && <p className="break-words text-slate-500">{block.translation}</p>}</article>) : onlyRemoved && <p className="flex h-full items-center justify-center text-sm text-slate-500">표시할 가사가 없습니다.</p>)}</div></div></div></div>
    </> : <>
      <div className="flex"><RubyHowTo /></div>
      <div className="space-y-3">{parsed?.blocks.map((block, index) => choices[index] ? <RubyPreview key={block.number} block={block} choice={choices[index]} editedGroups={editedGroups.get(index)} onChange={(choice, group) => updateChoice(index, choice, group)} /> : null)}</div>
    </>}
    {actionsTarget ? visible && createPortal(actions, actionsTarget) : <div className="flex flex-wrap gap-2">{actions}</div>}
  </section>
}
