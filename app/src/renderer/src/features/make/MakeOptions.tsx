import type { Dispatch, SetStateAction } from 'react'
import type { Model } from '@/lib/api'
import { changeLyricFile, defaultOutputPaths, makeOutputPaths, totalSemitones, type Gender, type MakeFormState } from './makeLogic'
import { PathField } from './PathField'

interface Props {
  form: MakeFormState
  setForm: Dispatch<SetStateAction<MakeFormState>>
  models: Model[] | null
}

const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50'

export function MakeOptions({ form, setForm, models }: Props) {
  const separators = models?.filter((model) => model.purpose === 'vocal-separation') ?? []
  const selectedId = form.karaoke ? 'melband-roformer-karaoke' : form.modelId
  const selected = models?.find((model) => model.id === selectedId)
  const rmvpe = models?.find((model) => model.id === 'rmvpe' && model.installed && model.supported)
  const total = totalSemitones(form.key, form.gender)
  const paths = makeOutputPaths(form)
  const defaultVocals = defaultOutputPaths(form.inputPath, total).vocals
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <label className="block text-sm font-semibold" htmlFor="separator-model">분리 모델</label>
        <select id="separator-model" className={control} value={selectedId} disabled={form.karaoke || !models} onChange={(event) => setForm((previous) => ({ ...previous, modelId: event.target.value }))}>
          {!separators.some((model) => model.id === selectedId) && <option value={selectedId} disabled>{selectedId} (목록 확인 중)</option>}
          {separators.map((model) => <option key={model.id} value={model.id} disabled={!model.installed || !model.supported}>{model.id}{!model.supported ? ' (사용 불가)' : !model.installed ? ' (미설치)' : ''}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-indigo-700" checked={form.karaoke} onChange={(event) => setForm((previous) => ({ ...previous, karaoke: event.target.checked }))} />가라오케 모드</label>
        {form.karaoke && <p className="text-sm text-slate-500">리드 보컬만 빼고 코러스는 남깁니다. 느립니다.</p>}
        {models && (!selected || !selected.installed || !selected.supported) && <p className="text-sm text-amber-700">선택한 모델을 준비 화면에서 받아 주세요.</p>}
      </div>
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">키와 남/여 전환</h3>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={control} disabled={form.key <= -12} aria-label="키 한 반음 낮추기" onClick={() => setForm((previous) => ({ ...previous, key: previous.key - 1 }))}>−</button>
          <output className="w-10 text-center text-sm" aria-label="키 단계">{form.key > 0 ? `+${form.key}` : form.key}</output>
          <button type="button" className={control} disabled={form.key >= 12} aria-label="키 한 반음 높이기" onClick={() => setForm((previous) => ({ ...previous, key: previous.key + 1 }))}>+</button>
          <label className="ml-2 text-sm" htmlFor="gender-switch">남/여 전환</label>
          <select id="gender-switch" className={control} value={form.gender ?? ''} onChange={(event) => setForm((previous) => ({ ...previous, gender: (event.target.value || null) as Gender }))}>
            <option value="">없음</option><option value="m2f">남→여 (+5)</option><option value="f2m">여→남 (−5)</option>
          </select>
        </div>
        <p className="text-sm text-slate-600">최종 반음: {total > 0 ? `+${total}` : total}</p>
      </div>
      <div className="space-y-3 rounded-xl bg-slate-50 p-4">
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-indigo-700" checked={form.guide} onChange={(event) => setForm((previous) => ({ ...previous, guide: event.target.checked }))} />멜로디 가이드</label>
        {form.guide && <>
          {!form.karaoke && <p className="text-sm text-slate-600">깨끗한 가이드를 위해 가라오케 모드를 권장합니다.</p>}
          <div className="flex flex-wrap items-center gap-3"><label htmlFor="guide-volume" className="text-sm">음량</label><input id="guide-volume" type="range" min={-30} max={6} step={0.5} value={form.guideLevelDb} onChange={(event) => setForm((previous) => ({ ...previous, guideLevelDb: Number(event.target.value) }))} /><input aria-label="가이드 음량 숫자" className={`${control} w-20`} type="number" min={-30} max={6} step={0.5} value={form.guideLevelDb} onChange={(event) => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setForm((previous) => ({ ...previous, guideLevelDb: Math.max(-30, Math.min(6, value)) })) }} /><span className="text-sm">dB</span></div>
          <div className="flex flex-wrap items-center gap-4 text-sm"><span>추출기</span>
            <label className="flex items-center gap-1"><input type="radio" name="pitch-extractor" checked={form.pitchExtractor === 'fcpe'} onChange={() => setForm((previous) => ({ ...previous, pitchExtractor: 'fcpe' }))} />FCPE</label>
            <label className="flex items-center gap-1"><input type="radio" name="pitch-extractor" checked={form.pitchExtractor === 'rmvpe'} disabled={!rmvpe} onChange={() => setForm((previous) => ({ ...previous, pitchExtractor: 'rmvpe' }))} />RMVPE{!rmvpe && ' (미설치)'}</label>
          </div>
        </>}
      </div>
      <div className="space-y-4 rounded-xl bg-slate-50 p-4">
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-indigo-700" checked={form.video} onChange={(event) => setForm((previous) => ({ ...previous, video: event.target.checked }))} />가사 영상</label>
        {form.video && <>
          <PathField label="가사 파일" title="가사 파일 선택" mode="open" path={form.lyricsPath} filters={[{ name: '텍스트 파일', extensions: ['txt'] }]} onChange={(path) => setForm((previous) => changeLyricFile(previous, 'lyricsPath', path))} />
          <PathField label="보조 파일 (발음·번역)" title="보조 파일 선택" mode="open" optional path={form.lyricsExtraPath} filters={[{ name: '텍스트 파일', extensions: ['txt'] }]} onChange={(path) => setForm((previous) => changeLyricFile(previous, 'lyricsExtraPath', path))} />
          <div className="flex items-center gap-3"><label htmlFor="lyrics-language" className="text-sm font-medium">언어</label><select id="lyrics-language" className={control} value={form.lyricsLang} onChange={(event) => setForm((previous) => ({ ...previous, lyricsLang: event.target.value as MakeFormState['lyricsLang'] }))}><option value="ja">일본어 (ja)</option><option value="ko">한국어 (ko)</option><option value="en">영어 (en)</option><option value="zh">중국어 (zh)</option></select></div>
          <PathField label="영상 저장 위치" title="영상 저장 위치" mode="save" path={paths.video} defaultPath={paths.video} filters={[{ name: 'MP4 파일', extensions: ['mp4'] }]} onChange={(path) => setForm((previous) => ({ ...previous, videoOverride: { mode: 'fixed', path } }))} />
        </>}
      </div>
      <details className="rounded-xl border border-slate-200 p-4">
        <summary className="cursor-pointer text-sm font-semibold">고급</summary>
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-4 text-sm"><span>MR 방식</span><label className="flex items-center gap-1"><input type="radio" name="mr-method" checked={form.mrMethod === 'stems'} onChange={() => setForm((previous) => ({ ...previous, mrMethod: 'stems' }))} />스템(모델 반주)</label><label className="flex items-center gap-1"><input type="radio" name="mr-method" checked={form.mrMethod === 'subtract'} onChange={() => setForm((previous) => ({ ...previous, mrMethod: 'subtract' }))} />원곡에서 보컬 빼기</label></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.saveVocals} onChange={(event) => setForm((previous) => ({ ...previous, saveVocals: event.target.checked }))} />분리한 보컬도 저장</label>
          {form.saveVocals && <PathField label="보컬 저장 위치" title="보컬 저장 위치" mode="save" path={paths.vocals} defaultPath={paths.vocals || defaultVocals} filters={[{ name: 'MP3 파일', extensions: ['mp3'] }]} onChange={(path) => setForm((previous) => ({ ...previous, vocalsOverride: { mode: 'fixed', path } }))} />}
        </div>
      </details>
    </div>
  )
}
