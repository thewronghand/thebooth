import { AnimatedHeight, Button, Modal, Select, type SelectOption } from '@thewrong/ui'
import { useRef, useState } from 'react'
import { errorMessage, type Api, type Model, type Song } from '@/lib/api'
import { useModels } from '@/lib/modelsContext'
import { IconAction } from './IconAction'
import { previousRegularModel } from './songLogic'
import { createAndMakeSong, defaultTitle, filename, initialSetup, saveMakeSettings } from './songSetup'

interface Props {
  api: Api
  song: Song | null
  sourcePath?: string
  isOpen: boolean
  onClose: () => void
  onPrepare: () => void
  onCreated: (song: Song, error: string | null) => void
  onSaved: (song: Song) => void
}

const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50'
const karaokeModel = 'melband-roformer-karaoke'
const LANGUAGE_OPTIONS: SelectOption[] = [
  { value: 'ja', label: '일본어' }, { value: 'ko', label: '한국어' }, { value: 'en', label: '영어' }, { value: 'zh', label: '중국어' }
]

function modelOptions(models: Model[] | null, selected: string): SelectOption[] {
  const separators = models?.filter((model) => model.purpose === 'vocal-separation') ?? []
  const options: SelectOption[] = separators.map((model) => ({
    value: model.id,
    label: `${model.id}${!model.installed ? ' (미설치)' : !model.supported ? ' (지원하지 않음)' : ''}`,
    disabled: !model.installed || !model.supported
  }))
  return separators.some((model) => model.id === selected) ? options : [{ value: selected, label: `${selected} (목록 확인 중)`, disabled: true }, ...options]
}

export function SongSetupModal({ api, song, sourcePath = '', isOpen, onClose, onPrepare, onCreated, onSaved }: Props) {
  const { models, error: modelsError } = useModels()
  const [form, setForm] = useState(() => initialSetup(song, sourcePath))
  const [titleEdited, setTitleEdited] = useState(false)
  const [previousModel, setPreviousModel] = useState(form.modelId === karaokeModel ? 'htdemucs' : form.modelId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const request = useRef(false)
  const hasLyrics = Boolean(form.lyricsPath || (song?.has_lyrics && !form.removeLyrics))
  const available = (id: string) => models?.some((model) => model.id === id && model.installed && model.supported) ?? false
  const missingModels = models && [
    !available(form.modelId) && form.modelId,
    form.pitchExtractor === 'rmvpe' && !available('rmvpe') && 'rmvpe',
    hasLyrics && !available('whisper-large-v3') && 'whisper-large-v3'
  ].filter((value): value is string => Boolean(value))
  const incomplete = !song && (!form.sourcePath || !form.title.trim() || !models || Boolean(missingModels?.length))
  const extraWithoutLyrics = Boolean(form.lyricsExtraPath && !form.lyricsPath)

  async function choose(kind: 'source' | 'lyrics' | 'extra'): Promise<void> {
    try {
      const audio = kind === 'source'
      const path = await window.thebooth.openFile({
        title: audio ? '음원 파일 선택' : kind === 'lyrics' ? '가사 파일 선택' : '보조 파일 선택',
        filters: [{ name: audio ? '오디오 파일' : '텍스트 파일', extensions: audio ? ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'webm', 'mp4'] : ['txt'] }]
      })
      if (!path) return
      setError(null)
      setForm((current) => kind === 'source'
        ? { ...current, sourcePath: path, title: titleEdited ? current.title : defaultTitle(path) }
        : kind === 'lyrics' ? { ...current, lyricsPath: path, removeLyrics: false } : { ...current, lyricsExtraPath: path, removeLyrics: false })
    } catch { setError('파일을 선택하지 못했습니다.') }
  }

  async function submit(): Promise<void> {
    if (request.current || incomplete || extraWithoutLyrics) return
    request.current = true
    setBusy(true)
    setError(null)
    try {
      if (song) {
        const result = await saveMakeSettings(api, song, form)
        onSaved(result.song)
        if (result.error) {
          if (result.song !== song) setForm((current) => ({ ...current, lyricsPath: '', lyricsExtraPath: '', removeLyrics: false }))
          setError(result.error)
        } else onClose()
      } else {
        const result = await createAndMakeSong(api, form)
        onCreated(result.song, result.error)
      }
    } catch (reason) { setError(errorMessage(reason, song ? '설정을 저장하지 못했습니다.' : '곡을 추가하지 못했습니다.')) }
    finally { request.current = false; setBusy(false) }
  }

  return <Modal isOpen={isOpen} onClose={() => { if (!request.current) onClose() }} title={song ? '만들기 설정' : '곡 추가'} widthPx={600}
    footer={<div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4"><Button variant="secondary" appearance="outlined" disabled={busy} onClick={onClose}>취소</Button><Button disabled={busy || incomplete || extraWithoutLyrics} onClick={() => void submit()}>{busy ? song ? '저장하는 중…' : '추가하는 중…' : song ? '저장' : '추가하고 만들기'}</Button></div>}>
    <AnimatedHeight>
      <fieldset disabled={busy} className="space-y-5 px-5 pb-5 disabled:opacity-60">
        <div className="space-y-2"><p className="text-sm font-semibold">원곡 파일</p>
          <div className="flex items-center gap-2"><p className="min-w-0 flex-1 break-all text-sm text-slate-600">{song ? song.source.original_name : form.sourcePath || '선택한 파일이 없습니다.'}</p>{!song && <Button size="small" variant="secondary" appearance="outlined" onClick={() => void choose('source')}>{form.sourcePath ? '변경' : '파일 선택'}</Button>}</div>
        </div>
        {!song && <label className="block space-y-2"><span className="text-sm font-semibold">제목</span><input className={`${control} w-full`} value={form.title} onChange={(event) => { setTitleEdited(true); setForm((current) => ({ ...current, title: event.target.value })) }} /></label>}
        <div className="space-y-3"><Select id="setup-model" variant="box" label="분리 모델" labelOption="sustain" value={form.modelId} disabled={busy || form.modelId === karaokeModel || !models} options={modelOptions(models, form.modelId)} onChange={(next) => {
          setPreviousModel(previousRegularModel(form.modelId, next, previousModel))
          setForm((current) => ({ ...current, modelId: next }))
        }} /><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.modelId === karaokeModel} onChange={(event) => {
          const checked = event.target.checked
          if (checked) setPreviousModel(form.modelId)
          setForm((current) => ({ ...current, modelId: checked ? karaokeModel : previousModel }))
        }} />가라오케 모드</label><p className="text-xs text-slate-500">가라오케 모드는 리드 보컬만 빼고 코러스는 남깁니다.</p></div>
        <details className="rounded-xl border border-slate-200 p-4"><summary className="cursor-pointer text-sm font-semibold">고급 · 음높이 추출기</summary><div className="mt-3 flex gap-4 text-sm"><label><input type="radio" name="setup-extractor" checked={form.pitchExtractor === 'fcpe'} onChange={() => setForm((current) => ({ ...current, pitchExtractor: 'fcpe' }))} /> FCPE</label><label><input type="radio" name="setup-extractor" checked={form.pitchExtractor === 'rmvpe'} disabled={!available('rmvpe')} onChange={() => setForm((current) => ({ ...current, pitchExtractor: 'rmvpe' }))} /> RMVPE{!available('rmvpe') && ' (미설치)'}</label></div></details>
        <div className="space-y-3 rounded-xl bg-slate-50 p-4"><h3 className="text-sm font-semibold">가사 · 선택 사항</h3>{!form.lyricsPath && !form.lyricsExtraPath && <p className="text-sm text-slate-600">{form.removeLyrics ? '저장하면 가사를 지웁니다.' : song?.has_lyrics ? `가사 저장됨${song.has_lyrics_extra ? ' · 보조 파일 저장됨' : ''}` : '가사가 없습니다.'}</p>}
          <div className="flex flex-wrap gap-2"><Button size="small" variant="secondary" appearance="outlined" onClick={() => void choose('lyrics')}>가사 파일 선택</Button><Button size="small" variant="secondary" appearance="outlined" onClick={() => void choose('extra')}>보조 파일 선택</Button>{(song?.has_lyrics || form.lyricsPath || form.lyricsExtraPath) && <IconAction label="가사 지우기" icon="trash" danger onClick={() => setForm((current) => ({ ...current, lyricsPath: '', lyricsExtraPath: '', removeLyrics: Boolean(song?.has_lyrics) }))} />}</div>
          {form.lyricsPath && <p className="break-all text-xs text-slate-500">{song ? '변경할' : '추가할'} 가사: {filename(form.lyricsPath)}</p>}{form.lyricsExtraPath && <p className="break-all text-xs text-slate-500">{song ? '변경할' : '추가할'} 보조 파일: {filename(form.lyricsExtraPath)} <IconAction label="선택 취소" icon="close" compact onClick={() => setForm((current) => ({ ...current, lyricsExtraPath: '' }))} /></p>}
          {extraWithoutLyrics && <p className="text-xs text-amber-700">보조 파일을 바꾸려면 가사 파일도 선택해 주세요.</p>}
          <Select id="setup-language" variant="box" selectSize="small" label="언어" labelOption="sustain" value={form.lyricsLang} disabled={busy} options={LANGUAGE_OPTIONS} onChange={(value) => setForm((current) => ({ ...current, lyricsLang: value }))} />
          {song?.has_lyrics && <p className="text-xs text-slate-500">가사를 바꿀 때 보조 파일을 선택하지 않으면 기존 보조 파일은 지워집니다.</p>}
        </div>
        {(!models || Boolean(missingModels?.length)) && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{models ? `필요한 모델을 받아 주세요: ${missingModels?.join(', ')}.` : modelsError ?? '모델 상태를 확인하는 중입니다.'} <button type="button" className="font-semibold underline" onClick={onPrepare}>준비 화면</button></p>}
        {error && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700" role="alert">{error}</p>}
      </fieldset>
    </AnimatedHeight>
  </Modal>
}
