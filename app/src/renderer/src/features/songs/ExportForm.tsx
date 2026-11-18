import { Badge, Button, Checkbox, Radio, Select, Slider, type SelectOption } from '@thewrong/ui'
import { useEffect, useState } from 'react'
import { CHECKBOX_CLASS_NAME } from '@/components/checkboxStyles'
import { errorMessage, type Api, type ExportSettings, type Gender, type Model, type Song } from '@/lib/api'
import { BoxOpacityControls } from './BoxOpacityInput'
import { IconAction } from './IconAction'
import { addVariant, availableExport, boxEnabled, committedBoxOpacity, exportProblem, exportRequest, genderFromValue, initialExport, mp4Reason, removeVariant, selectedBackground, totalSemitones, variantLabel } from './songLogic'

const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50'
// Select는 빈 값을 '선택 안 함'으로 다루므로 전환 없음은 별도 값으로 둔다
const GENDER_OPTIONS: SelectOption[] = [
  { value: 'none', label: '전환 없음' }, { value: 'm2f', label: '남→여 +5' }, { value: 'f2m', label: '여→남 -5' }
]

export function ExportForm({ api, song, setSong, models, busy, onPrepare, onExport }: { api: Api; song: Song; setSong: (song: Song) => void; models: Model[] | null; busy: boolean; onPrepare: () => void; onExport: (form: ExportSettings) => void }) {
  const [form, setForm] = useState(() => initialExport(song.export_defaults))
  const [opacityText, setOpacityText] = useState(() => String(form.box_opacity))
  const [key, setKey] = useState(0)
  const [gender, setGender] = useState<Gender>(null)
  const [error, setError] = useState<string | null>(null)
  const [backgroundPending, setBackgroundPending] = useState(false)
  const backgroundFilename = song.background?.filename ?? null
  const backgroundOriginalName = song.background?.original_name ?? null
  const [backgroundRevision, setBackgroundRevision] = useState(0)
  const [preview, setPreview] = useState<{ filename: string; originalName: string; revision: number; data: string | null } | null>(null)
  useEffect(() => {
    let active = true
    if (backgroundFilename && backgroundOriginalName) void window.thebooth.getSongBackground(song.id).then((value) => { if (active) setPreview({ filename: backgroundFilename, originalName: backgroundOriginalName, revision: backgroundRevision, data: value }) }).catch(() => { if (active) setError('배경 미리보기를 불러오지 못했습니다.') })
    return () => { active = false }
  }, [song.id, backgroundFilename, backgroundOriginalName, backgroundRevision])
  const reason = mp4Reason(song, models)
  const normalizedForm = !song.source.video && form.background === 'source' ? { ...form, background: null } : form
  const effectiveForm = availableExport(normalizedForm, Boolean(reason))
  const problem = exportProblem(song, effectiveForm, models)
  const made = song.status.separation === 'ready'
  const mp4Selected = effectiveForm.formats.includes('mp4')
  const videoDisabled = busy || backgroundPending || !made || !mp4Selected
  const selected = selectedBackground(normalizedForm, song)
  const boxDefault = selected !== 'solid'
  async function chooseBackground(): Promise<void> {
    setError(null); setBackgroundPending(true)
    try {
      const path = await window.thebooth.openFile({ title: '배경 이미지 선택', filters: [{ name: '이미지', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })
      if (path) { setSong(await api.setBackground(song.id, path)); setBackgroundRevision((value) => value + 1) }
    } catch (reason) { setError(errorMessage(reason, '배경 이미지를 선택하지 못했습니다.')) }
    finally { setBackgroundPending(false) }
  }
  async function clearBackground(): Promise<void> {
    setError(null); setBackgroundPending(true)
    try { setSong(await api.deleteBackground(song.id)); setBackgroundRevision((value) => value + 1) }
    catch (reason) { setError(errorMessage(reason, '배경 이미지를 지우지 못했습니다.')) }
    finally { setBackgroundPending(false) }
  }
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
        {(['mp3', 'mp4'] as const).map((format) => <label key={format} className="flex items-center gap-2"><Checkbox.Line size={20} className={CHECKBOX_CLASS_NAME} checked={effectiveForm.formats.includes(format)} disabled={format === 'mp4' && Boolean(reason)} onChange={(event) => { const checked = event.target.checked; setForm((previous) => { const available = availableExport(previous, Boolean(reason)); return { ...previous, formats: checked ? [...available.formats, format] : available.formats.filter((item) => item !== format) } }) }} />{format.toUpperCase()}</label>)}
      </div></div>
      {!mp4Selected && <p className="text-xs text-slate-500">배경, 자막 박스와 해상도는 MP4를 선택하면 설정할 수 있습니다.</p>}
      <fieldset disabled={videoDisabled} className="space-y-4 rounded-xl bg-slate-50 p-4 disabled:opacity-60">
        <div className="space-y-2"><h3 className="text-sm font-semibold">배경</h3>
          {song.source.video && <fieldset><legend className="sr-only">배경 선택</legend><Radio.Group className="flex flex-wrap gap-4">
            <Radio.Item name="video-background" value="source" checked={selected === 'source'} onChange={() => setForm((previous) => ({ ...previous, background: 'source' }))}>원본 영상</Radio.Item>
            <Radio.Item name="video-background" value="image" checked={selected === 'image'} onChange={() => setForm((previous) => ({ ...previous, background: 'image' }))}>배경 이미지</Radio.Item>
            <Radio.Item name="video-background" value="solid" checked={selected === 'solid'} onChange={() => setForm((previous) => ({ ...previous, background: 'solid' }))}>단색(검은 화면)</Radio.Item>
          </Radio.Group></fieldset>}
          {song.source.video && selected === 'source' && <p className="text-xs text-slate-500">원본 영상에 가사·자막이 들어 있으면 겹쳐 보입니다.</p>}
          {(!song.source.video || selected === 'image') && <>
            {song.background ? <div className="flex items-center gap-3">{preview?.filename === backgroundFilename && preview?.originalName === backgroundOriginalName && preview?.revision === backgroundRevision && preview?.data && <img src={preview.data} alt="배경 미리보기" className="h-16 w-28 rounded-md object-cover" />}<span className="break-all text-sm">{song.background.original_name}</span></div> : !song.source.video && <p className="text-sm text-slate-600">단색 배경</p>}
            <div className="flex gap-2"><Button type="button" size="small" variant="secondary" appearance="outlined" disabled={videoDisabled} onClick={() => void chooseBackground()}>{song.background ? '바꾸기' : '이미지 선택'}</Button>{song.background && <IconAction label="지우기" icon="trash" disabled={videoDisabled} onClick={() => void clearBackground()} />}</div>
          </>}
        </div>
        <div className="space-y-2"><label className="flex items-center gap-2 text-sm font-semibold"><Checkbox.Line size={20} className={CHECKBOX_CLASS_NAME} checked={boxEnabled(form, boxDefault)} onChange={(event) => setForm((previous) => ({ ...previous, box: event.target.checked }))} />자막 박스</label>
          <BoxOpacityControls disabled={videoDisabled || !boxEnabled(form, boxDefault)} value={form.box_opacity} draft={opacityText} onSlide={(value) => { setOpacityText(String(value)); setForm((previous) => ({ ...previous, box_opacity: value })) }} onDraft={setOpacityText} onCommit={(draft) => { const value = committedBoxOpacity(draft, form.box_opacity); setOpacityText(String(value)); setForm((previous) => ({ ...previous, box_opacity: value })) }} />
        </div>
        <div className="space-y-2"><label htmlFor="export-resolution" className="text-sm font-semibold">해상도</label><div className="max-w-xs"><Select id="export-resolution" variant="box" selectSize="small" value={form.resolution} disabled={videoDisabled} options={[{ value: '1280x720', label: '1280×720' }, { value: '1920x1080', label: '1920×1080' }]} onChange={(value) => { if (value === '1280x720' || value === '1920x1080') setForm((previous) => ({ ...previous, resolution: value })) }} /></div><p className="text-xs text-slate-500">1920×1080: TJ 이동식 M1·M2 화면</p></div>
      </fieldset>
      <div className="space-y-3"><h3 className="text-sm font-semibold">키 목록</h3><div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="small" variant="secondary" appearance="outlined" aria-label="키 한 반음 낮추기" disabled={key <= -12} onClick={() => setKey((value) => value - 1)}>-</Button><output aria-label="키 단계" className="w-8 text-center text-sm">{key > 0 ? `+${key}` : key}</output><Button type="button" size="small" variant="secondary" appearance="outlined" aria-label="키 한 반음 높이기" disabled={key >= 12} onClick={() => setKey((value) => value + 1)}>+</Button>
        <Select id="export-gender" aria-label="남녀 전환" variant="box" selectSize="small" containerProps={{ className: 'w-40' }} value={gender ?? 'none'} disabled={busy || !made} options={GENDER_OPTIONS} onChange={(value) => setGender(genderFromValue(value === 'none' ? '' : value))} />
        <span className="text-sm text-slate-600">최종 {totalSemitones({ key, gender }) > 0 ? '+' : ''}{totalSemitones({ key, gender })}반음</span>
        <Button type="button" size="small" variant="secondary" appearance="outlined" onClick={add}>키 추가</Button>
      </div><ul className="flex flex-wrap gap-2">{form.variants.map((variant) => <li key={`${variant.gender}:${variant.key}`}><Badge variant="weak" color="primary" className="gap-2">{variantLabel(variant)} · 최종 {totalSemitones(variant) > 0 ? '+' : ''}{totalSemitones(variant)}반음 <IconAction label={`${variantLabel(variant)} 삭제`} icon="close" compact onClick={() => setForm((previous) => ({ ...previous, variants: removeVariant(previous.variants, variant) }))} /></Badge></li>)}</ul></div>
      <div className="space-y-3 rounded-xl bg-slate-50 p-4"><label className="flex items-center gap-2 text-sm font-semibold"><Checkbox.Line size={20} className={CHECKBOX_CLASS_NAME} checked={form.guide} onChange={(event) => setForm((previous) => ({ ...previous, guide: event.target.checked }))} />멜로디 가이드</label>
        {form.guide && <div className="flex flex-wrap items-center gap-3"><label htmlFor="guide-level" className="text-sm">음량</label><Slider id="guide-level" min={-30} max={6} step={0.5} value={form.guide_level_db} onValueChange={(value) => setForm((previous) => ({ ...previous, guide_level_db: value }))} formatValue={(value) => `${value} dB`} className="w-32" /><input className={`${control} w-20`} aria-label="가이드 음량 숫자" type="number" min={-30} max={6} step={0.5} value={form.guide_level_db} onChange={(event) => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setForm((previous) => ({ ...previous, guide_level_db: Math.max(-30, Math.min(6, value)) })) }} /><span className="text-sm">dB</span></div>}</div>
      <details className="rounded-xl border border-slate-200 p-4"><summary className="cursor-pointer text-sm font-semibold">고급</summary><div className="mt-4 space-y-3 text-sm"><fieldset><legend>MR 방식</legend><Radio.Group className="mt-2 flex flex-wrap gap-4"><Radio.Item name="mr-method" value="stems" checked={form.mr_method === 'stems'} onChange={() => setForm((previous) => ({ ...previous, mr_method: 'stems' }))}>스템</Radio.Item><Radio.Item name="mr-method" value="subtract" checked={form.mr_method === 'subtract'} onChange={() => setForm((previous) => ({ ...previous, mr_method: 'subtract' }))}>원곡에서 보컬 빼기</Radio.Item></Radio.Group></fieldset><label className="flex items-center gap-2"><Checkbox.Line size={20} className={CHECKBOX_CLASS_NAME} checked={form.save_vocals} onChange={(event) => setForm((previous) => ({ ...previous, save_vocals: event.target.checked }))} />분리한 보컬도 저장</label></div></details>
      <div className="space-y-2"><div className="flex items-center gap-3"><span className="text-sm font-semibold">저장 폴더</span><Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => void chooseFolder()}>폴더 선택</Button></div><p className="break-all text-xs text-slate-500">{form.output_dir || '저장 폴더를 선택해 주세요.'}</p></div>
    </fieldset>
    {reason && <p className="text-xs text-slate-500">{reason} {reason.includes('준비 화면') && <Button type="button" appearance="link" color="inherit" onClick={onPrepare}>준비 화면</Button>}</p>}
    <p className="text-xs text-slate-500">파일 이름은 자동으로 정하며, 같은 이름이 있으면 번호를 붙입니다.</p>
    {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
    {problem && <p className="text-sm text-slate-600">{problem}</p>}
    <Button type="button" disabled={busy || backgroundPending || Boolean(problem)} onClick={() => onExport(exportRequest(effectiveForm))}>내보내기</Button>
  </section>
}
