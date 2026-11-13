import { Button, Select } from '@thewrong/ui'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { errorMessage, type Api, type LyricsEditorState, type ParsedLyrics, type Song } from '@/lib/api'
import { initialChoices, nextStep, saveBody, type RubyChoice } from './lyricsEditorLogic'
import { RubyPreview } from './RubyPreview'
import { TimingEditor } from './TimingEditor'

interface Props { api: Api; song: Song; busy: boolean; onSaved: (song: Song) => void; onMake: () => Promise<void>; onChanged: () => void }

export function LyricsEditor({ api, song, busy, onSaved, onMake, onChanged }: Props) {
  const [text, setText] = useState('')
  const [language, setLanguage] = useState(song.make_settings.lyrics_lang)
  const [loaded, setLoaded] = useState(false)
  const [parsed, setParsed] = useState<ParsedLyrics | null>(null)
  const [choices, setChoices] = useState<RubyChoice[]>([])
  const [savedSignature, setSavedSignature] = useState('')
  const [step, setStep] = useState(0)
  const [onlyUncertain, setOnlyUncertain] = useState(true)
  // 한 번 손댄 블록은 확인이 끝나도 목록에 남겨 결과를 보고 되돌릴 수 있게 한다
  const [touched, setTouched] = useState<ReadonlySet<number>>(new Set())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const restored = useRef<LyricsEditorState | null>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let active = true
    void api.getLyricsEditor(song.id).then((value) => {
      if (!active) return
      restored.current = value; setText(value.text); setLanguage(value.language); setLoaded(true)
    }).catch((reason: unknown) => { if (active) setError(errorMessage(reason, '가사를 불러오지 못했습니다.')) })
    return () => { active = false }
  }, [api, song.id])
  useEffect(() => {
    if (!loaded) return
    let active = true
    const timer = window.setTimeout(() => {
      void api.parseLyrics(text, language).then((result) => {
        if (!active) return
        const previous = restored.current?.text === text && restored.current.language === language ? restored.current : undefined
        const next = initialChoices(result, previous)
        setParsed(result); setChoices(next); setError(null)
        if (previous) { setSavedSignature(JSON.stringify(saveBody(text, language, next))); restored.current = null }
      }).catch((reason: unknown) => { if (active) setError(errorMessage(reason, '가사를 나누지 못했습니다.')) })
    }, 180)
    return () => { active = false; window.clearTimeout(timer) }
  }, [api, loaded, text, language])

  const valid = Boolean(parsed?.blocks.length && parsed.blocks.every((block) => !block.error) && choices.length === parsed.blocks.length)
  const remaining = choices.reduce((sum, choice) => sum + choice.confirmed.filter((value) => !value).length, 0)
  const dirty = !valid || JSON.stringify(saveBody(text, language, choices)) !== savedSignature
  const timingReady = song.status.alignment === 'ready' && !dirty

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
    if (!valid || pending || busy || (language === 'ja' && remaining)) return
    setPending(true); setError(null)
    try {
      const body = saveBody(text, language, choices)
      const saved = await api.saveLyricsEditor(song.id, body)
      setSavedSignature(JSON.stringify(body)); onSaved(saved)
      await onMake()
    } catch (reason) { setError(errorMessage(reason, '가사를 저장하지 못했습니다.')) }
    finally { setPending(false) }
  }
  function updateChoice(index: number, choice: RubyChoice): void {
    setChoices((previous) => previous.map((item, i) => i === index ? choice : item))
    setTouched((previous) => new Set(previous).add(index))
  }
  async function clearLyrics(): Promise<void> {
    if (pending || busy || !window.confirm('저장된 가사와 정렬 결과를 지울까요?')) return
    setPending(true); setError(null)
    try {
      const body = { text: '', language, blocks: [] }
      onSaved(await api.saveLyricsEditor(song.id, body)); setSavedSignature(JSON.stringify(body))
    } catch (reason) { setError(errorMessage(reason, '가사를 지우지 못했습니다.')) }
    finally { setPending(false) }
  }

  return <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
    <h2 className="text-xl font-bold">가사</h2>
    <ol className="flex flex-wrap gap-3 text-sm" aria-label="가사 편집 단계">{['붙여넣기', '루비 확인', '타이밍'].map((label, index) => <li key={label} aria-current={step === index ? 'step' : undefined} className={step === index ? 'font-bold text-indigo-700' : 'text-slate-500'}>{index + 1}. {label}{index === 1 && language !== 'ja' ? ' (건너뜀)' : ''}</li>)}</ol>
    {error && <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700" role="alert">{error}</p>}
    {!loaded ? <p className="text-sm text-slate-500">가사를 불러오는 중…</p> : step === 0 ? <>
      <div className="max-w-xs"><label htmlFor="lyrics-language" className="text-sm font-semibold">가사 언어</label><Select id="lyrics-language" variant="box" value={language} options={[{ value: 'ja', label: '일본어' }, { value: 'ko', label: '한국어' }, { value: 'en', label: '영어' }, { value: 'zh', label: '중국어' }]} onChange={(value) => { setParsed(null); setLanguage(value) }} /></div>
      <div className="grid gap-4 lg:grid-cols-2"><div className="space-y-2"><label htmlFor="lyrics-text" className="block text-sm font-semibold">가사 붙여넣기</label><textarea id="lyrics-text" className="min-h-80 w-full resize-y rounded-lg border border-slate-300 p-3 text-sm" value={text} maxLength={200000} onChange={(event) => { setParsed(null); setText(event.target.value) }} placeholder="원문, 발음, 선택 번역을 차례로 입력하고 블록 사이는 빈 줄로 구분하세요." /><input ref={input} type="file" accept=".txt,text/plain" className="sr-only" aria-label="가사 텍스트 파일" onChange={(event) => void fromFile(event)} /><Button size="small" variant="secondary" appearance="outlined" onClick={() => input.current?.click()}>파일에서 불러오기</Button></div>
        <div className="space-y-3"><h3 className="text-sm font-semibold">나눈 결과</h3>{parsed ? <><p className="text-sm text-slate-600">{parsed.blocks.length}블록 · 섹션 {parsed.removed_sections}개, 각주 {parsed.removed_notes}개 제거</p><div className="max-h-96 space-y-2 overflow-y-auto">{parsed.blocks.map((block) => <article key={block.number} className="rounded-lg bg-slate-50 p-3 text-sm"><strong>{block.number}번째 블록</strong>{block.error && <p className="text-rose-700">{block.error}</p>}<p className="mt-1 break-words">{block.original}</p><p className="break-words text-slate-600">{block.pronunciation}</p>{block.translation && <p className="break-words text-slate-500">{block.translation}</p>}</article>)}</div></> : <p className="text-sm text-slate-500">입력 내용을 확인하는 중…</p>}</div></div>
      {language !== 'ja' && <p className="text-sm text-slate-600">일본어가 아니므로 루비 확인을 건너뜁니다.</p>}
      <div className="flex flex-wrap gap-2">{language === 'ja' ? <Button disabled={!valid} onClick={() => setStep(nextStep(0, language, valid, timingReady))}>다음 · 루비 확인</Button> : <Button disabled={!valid || busy || pending} onClick={() => void saveAndMake()}>저장하고 정렬</Button>}{timingReady && <Button variant="secondary" appearance="outlined" onClick={() => setStep(2)}>타이밍으로</Button>}{!text.trim() && song.has_lyrics && <Button variant="danger" appearance="outlined" disabled={busy || pending} onClick={() => void clearLyrics()}>저장된 가사 지우기</Button>}</div>
    </> : step === 1 ? <>
      <p className="text-sm text-slate-600">한자 뒤 가나를 눌러 루비와 가사의 경계를 정하세요. 점선은 확인이 필요한 추정입니다.</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyUncertain} onChange={(event) => setOnlyUncertain(event.target.checked)} />확인 필요만 보기</label><p className="text-sm text-slate-600">확인 필요 {remaining}곳</p>
      <div className="space-y-3">{parsed?.blocks.map((block, index) => choices[index] && (!onlyUncertain || touched.has(index) || choices[index].confirmed.some((value) => !value)) ? <RubyPreview key={block.number} block={block} choice={choices[index]} onChange={(choice) => updateChoice(index, choice)} /> : null)}{onlyUncertain && remaining === 0 && <p className="text-sm text-slate-600">확인이 필요한 곳이 없습니다. 전체를 보려면 체크를 해제하세요.</p>}</div>
      <div className="flex flex-wrap gap-2"><Button variant="secondary" appearance="outlined" onClick={() => setStep(0)}>이전</Button><Button disabled={!valid || remaining > 0 || busy || pending} onClick={() => void saveAndMake()}>저장하고 정렬</Button><Button variant="secondary" appearance="outlined" disabled={!timingReady} onClick={() => setStep(nextStep(1, language, valid, timingReady))}>다음 · 타이밍</Button></div>
      {!timingReady && <p className="text-xs text-slate-500">가사를 저장하고 정렬이 끝나면 타이밍을 편집할 수 있습니다.</p>}
    </> : <><TimingEditor api={api} songId={song.id} busy={busy} onChanged={onChanged} /><Button variant="secondary" appearance="outlined" onClick={() => setStep(language === 'ja' ? 1 : 0)}>이전</Button></>}
  </section>
}
