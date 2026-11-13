import { Button, Select, type SelectOption } from '@thewrong/ui'
import { useState } from 'react'
import type { ExportSettings, Gender, Model, Song } from '@/lib/api'
import { addVariant, availableExport, exportProblem, exportRequest, genderFromValue, initialExport, mp4Reason, removeVariant, totalSemitones, variantLabel } from './songLogic'

const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50'
// Select는 빈 값을 '선택 안 함'으로 다루므로 전환 없음은 별도 값으로 둔다
const GENDER_OPTIONS: SelectOption[] = [
  { value: 'none', label: '전환 없음' }, { value: 'm2f', label: '남→여 +5' }, { value: 'f2m', label: '여→남 -5' }
]

export function ExportForm({ song, models, busy, onPrepare, onExport }: { song: Song; models: Model[] | null; busy: boolean; onPrepare: () => void; onExport: (form: ExportSettings) => void }) {
  const [form, setForm] = useState(() => initialExport(song.export_defaults))
  const [key, setKey] = useState(0)
  const [gender, setGender] = useState<Gender>(null)
  const [error, setError] = useState<string | null>(null)
  const reason = mp4Reason(song, models)
  const effectiveForm = availableExport(form, Boolean(reason))
  const problem = exportProblem(song, effectiveForm, models)
  const made = song.status.separation === 'ready'
  async function chooseFolder(): Promise<void> {
    try {
      const folder = await window.thebooth.openFolder()
      if (folder) setForm((previous) => ({ ...previous, output_dir: folder }))
    } catch { setError('저장 폴더를 선택하지 못했습니다.') }
  }
  function add(): void {
    const next = addVariant(form.variants, { key, gender })
    setForm((previous) => ({ ...previous, variants: next.variants }))
    setError(next.error)
  }
  return <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
    <h2 className="text-xl font-bold">내보내기</h2>
    <p className="text-sm text-slate-600">만들어 둔 곡을 여러 키와 형식으로 내보냅니다.</p>
    <fieldset disabled={busy || !made} className="space-y-5 disabled:opacity-60">
      <div className="space-y-2"><h3 className="text-sm font-semibold">형식</h3><div className="flex flex-wrap gap-5 text-sm">
        {(['mp3', 'mp4'] as const).map((format) => <label key={format} className="flex items-center gap-2"><input type="checkbox" checked={effectiveForm.formats.includes(format)} disabled={format === 'mp4' && Boolean(reason)} onChange={(event) => { const checked = event.target.checked; setForm((previous) => { const available = availableExport(previous, Boolean(reason)); return { ...previous, formats: checked ? [...available.formats, format] : available.formats.filter((item) => item !== format) } }) }} />{format.toUpperCase()}</label>)}
      </div></div>
      <div className="space-y-3"><h3 className="text-sm font-semibold">키 목록</h3><div className="flex flex-wrap items-center gap-2">
        <button type="button" className={control} aria-label="키 한 반음 낮추기" disabled={key <= -12} onClick={() => setKey((value) => value - 1)}>-</button><output aria-label="키 단계" className="w-8 text-center text-sm">{key > 0 ? `+${key}` : key}</output><button type="button" className={control} aria-label="키 한 반음 높이기" disabled={key >= 12} onClick={() => setKey((value) => value + 1)}>+</button>
        {/* Select는 aria-label을 트리거에 넘기지 않아 id로 숨은 라벨을 연결한다 */}
        <label htmlFor="export-gender" className="sr-only">남녀 전환</label>
        {/* Select는 컨테이너 폭을 다 쓰므로 한 줄 배치를 위해 폭을 고정한다 */}
        <div className="w-40"><Select id="export-gender" variant="box" selectSize="small" value={gender ?? 'none'} disabled={busy || !made} options={GENDER_OPTIONS} onChange={(value) => setGender(genderFromValue(value === 'none' ? '' : value))} /></div>
        <span className="text-sm text-slate-600">최종 {totalSemitones({ key, gender }) > 0 ? '+' : ''}{totalSemitones({ key, gender })}반음</span>
        <Button type="button" size="small" variant="secondary" appearance="outlined" onClick={add}>키 추가</Button>
      </div><ul className="flex flex-wrap gap-2">{form.variants.map((variant) => <li key={`${variant.gender}:${variant.key}`} className="flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-sm text-indigo-800">{variantLabel(variant)} · 최종 {totalSemitones(variant) > 0 ? '+' : ''}{totalSemitones(variant)}반음 <button type="button" aria-label={`${variantLabel(variant)} 삭제`} onClick={() => setForm((previous) => ({ ...previous, variants: removeVariant(previous.variants, variant) }))}>×</button></li>)}</ul></div>
      <div className="space-y-3 rounded-xl bg-slate-50 p-4"><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={form.guide} onChange={(event) => setForm((previous) => ({ ...previous, guide: event.target.checked }))} />멜로디 가이드</label>
        {form.guide && <div className="flex flex-wrap items-center gap-3"><label htmlFor="guide-level" className="text-sm">음량</label><input id="guide-level" type="range" min={-30} max={6} step={0.5} value={form.guide_level_db} onChange={(event) => setForm((previous) => ({ ...previous, guide_level_db: Number(event.target.value) }))} /><input className={`${control} w-20`} aria-label="가이드 음량 숫자" type="number" min={-30} max={6} step={0.5} value={form.guide_level_db} onChange={(event) => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setForm((previous) => ({ ...previous, guide_level_db: Math.max(-30, Math.min(6, value)) })) }} /><span className="text-sm">dB</span></div>}</div>
      <details className="rounded-xl border border-slate-200 p-4"><summary className="cursor-pointer text-sm font-semibold">고급</summary><div className="mt-4 space-y-3 text-sm"><div className="flex flex-wrap gap-4"><span>MR 방식</span><label><input type="radio" name="mr-method" checked={form.mr_method === 'stems'} onChange={() => setForm((previous) => ({ ...previous, mr_method: 'stems' }))} /> 스템</label><label><input type="radio" name="mr-method" checked={form.mr_method === 'subtract'} onChange={() => setForm((previous) => ({ ...previous, mr_method: 'subtract' }))} /> 원곡에서 보컬 빼기</label></div><label className="flex items-center gap-2"><input type="checkbox" checked={form.save_vocals} onChange={(event) => setForm((previous) => ({ ...previous, save_vocals: event.target.checked }))} />분리한 보컬도 저장</label></div></details>
      <div className="space-y-2"><div className="flex items-center gap-3"><span className="text-sm font-semibold">저장 폴더</span><Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => void chooseFolder()}>폴더 선택</Button></div><p className="break-all text-xs text-slate-500">{form.output_dir || '저장 폴더를 선택해 주세요.'}</p></div>
    </fieldset>
    {reason && <p className="text-xs text-slate-500">{reason} {reason.includes('준비 화면') && <button type="button" className="underline" onClick={onPrepare}>준비 화면</button>}</p>}
    <p className="text-xs text-slate-500">파일 이름은 자동으로 정하며, 같은 이름이 있으면 번호를 붙입니다.</p>
    {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
    {problem && <p className="text-sm text-slate-600">{problem}</p>}
    <Button type="button" disabled={busy || Boolean(problem)} onClick={() => onExport(exportRequest(effectiveForm))}>내보내기</Button>
  </section>
}
