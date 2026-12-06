import { Badge, Button, Checkbox, Radio, Select, Slider, type SelectOption } from '@thewrong/ui'
import { useState, type Dispatch, type SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import { CHECKBOX_CLASS_NAME } from '@/components/checkboxStyles'
import { WriteHelpView } from '@/components/WriteHelpView'
import type { WriteHelp } from '@/lib/folderCheck'
import type { ExportSettings, Gender, Model, Song } from '@/lib/api'
import { IconAction } from './IconAction'
import { MR_METHODS, addVariant, boxEnabled, exportProblem, exportRequest, genderFromValue, mp4Problem, removeVariant, selectedBackground, totalSemitones, variantLabel } from './songLogic'
import { bridge } from '@/lib/bridge'

const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50'
// Select는 빈 값을 '선택 안 함'으로 다루므로 전환 없음은 별도 값으로 둔다
const GENDER_OPTIONS: SelectOption[] = [
  { value: 'none', label: '전환 없음' }, { value: 'm2f', label: '남→여 +5' }, { value: 'f2m', label: '여→남 -5' }
]

export function ExportForm({ song, models, busy, exportBlocked = false, onPrepare, onExport, value: form, onChange: setForm, actionsTarget, checkFolder }: { song: Song; models: Model[] | null; busy: boolean; exportBlocked?: boolean; onPrepare: () => void; onExport: (form: ExportSettings) => void; value: ExportSettings; onChange: Dispatch<SetStateAction<ExportSettings>>; /** 내보내기 버튼을 놓을 곳(모달 푸터). 없으면 본문 맨 아래. */ actionsTarget?: HTMLElement | null; /** 고른 저장 폴더의 쓰기 확인(메인·사이드카). 실패 안내를 돌려주면 폴더를 바꾸지 않는다. */ checkFolder?: (path: string) => Promise<WriteHelp | null> }) {
  const [key, setKey] = useState(0)
  const [gender, setGender] = useState<Gender>(null)
  const [error, setError] = useState<string | null>(null)
  const [writeHelp, setWriteHelp] = useState<WriteHelp | null>(null)
  const lyricsReady = song.has_lyrics && song.status.alignment === 'ready'
  const reason = mp4Problem(song, models, lyricsReady && form.lyrics !== false)
  const normalizedForm = !song.source?.video && form.background === 'source' ? { ...form, background: null } : form
  const effectiveForm = lyricsReady ? normalizedForm : { ...normalizedForm, lyrics: false }
  const problem = exportProblem(song, effectiveForm, models)
  const made = song.status.separation === 'ready'
  const mp4Selected = effectiveForm.formats.includes('mp4')
  const selected = selectedBackground(normalizedForm, song)
  const backgroundLabel = selected === 'source' ? '원본 영상' : selected === 'image' ? '배경 이미지' : '단색'
  const boxLabel = boxEnabled(form, selected !== 'solid') ? `박스 ${form.box_opacity}%` : '박스 없음'
  async function chooseFolder(): Promise<void> {
    try {
      const folder = await bridge().openFolder()
      if (!folder) return
      const failure = checkFolder ? await checkFolder(folder) : null
      setWriteHelp(failure)
      if (!failure) setForm((previous) => ({ ...previous, output_dir: folder }))
    } catch { setError('저장 폴더를 선택하지 못했습니다.') }
  }
  function add(): void {
    const next = addVariant(form.variants, { key, gender })
    setForm((previous) => ({ ...previous, variants: next.variants }))
    setError(next.error)
  }
  const exportButton = <Button type="button" disabled={busy || exportBlocked || Boolean(problem)} onClick={() => onExport(exportRequest(effectiveForm))}>내보내기</Button>
  return <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
    <fieldset disabled={busy || !made} className="space-y-5 disabled:opacity-60">
      {mp4Selected && <div className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
        {lyricsReady ? <label className="flex items-center gap-2"><Checkbox.Line size={20} className={CHECKBOX_CLASS_NAME} checked={form.lyrics !== false} onChange={(event) => setForm((previous) => ({ ...previous, lyrics: event.target.checked }))} />가사 포함</label> : <p>{song.has_lyrics ? "가사 정렬이 끝나지 않아 가사 없이 내보냅니다. 편집기 '가사' 탭에서 고칠 수 있습니다." : "가사는 편집기 '가사' 탭에서 넣을 수 있습니다."}</p>}
        <p>{form.resolution.replace('x', '×')} · {backgroundLabel}{lyricsReady && form.lyrics !== false && <> · {boxLabel}{form.ruby && song.has_ruby && ' · 루비'}{form.countdown && ' · 카운트다운'}</>}{form.title_card && ' · 곡 정보 카드'}</p>
        <p className="text-slate-600">편집기 '화면' 탭에서 바꿀 수 있습니다.</p>
      </div>}
      {mp4Selected && <label className="flex items-center gap-2 text-sm"><Checkbox.Line size={20} className={CHECKBOX_CLASS_NAME} checked={form.formats.includes('mp3')} onChange={(event) => setForm((previous) => ({ ...previous, formats: event.target.checked ? ['mp3', 'mp4'] : ['mp4'] }))} />같은 키로 MP3도 함께 만들기</label>}
      <div className="space-y-3"><h3 className="text-sm font-semibold">키 목록</h3><div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="small" variant="secondary" appearance="outlined" aria-label="키 한 반음 낮추기" disabled={key <= -12} onClick={() => setKey((value) => value - 1)}>-</Button><output aria-label="키 단계" className="w-8 text-center text-sm">{key > 0 ? `+${key}` : key}</output><Button type="button" size="small" variant="secondary" appearance="outlined" aria-label="키 한 반음 높이기" disabled={key >= 12} onClick={() => setKey((value) => value + 1)}>+</Button>
        <Select id="export-gender" aria-label="남녀 전환" variant="box" selectSize="small" containerProps={{ className: 'w-40' }} value={gender ?? 'none'} disabled={busy || !made} options={GENDER_OPTIONS} onChange={(value) => setGender(genderFromValue(value === 'none' ? '' : value))} />
        <span className="text-sm text-slate-600">최종 {totalSemitones({ key, gender }) > 0 ? '+' : ''}{totalSemitones({ key, gender })}반음</span>
        <Button type="button" size="small" variant="secondary" appearance="outlined" onClick={add}>키 추가</Button>
      </div><p className="text-xs text-slate-500">첫 번째 키는 편집기 믹서의 키예요.</p><ul className="flex flex-wrap gap-2">{form.variants.map((variant) => <li key={`${variant.gender}:${variant.key}`}><Badge variant="weak" color="primary" className="gap-2">{variantLabel(variant)} · 최종 {totalSemitones(variant) > 0 ? '+' : ''}{totalSemitones(variant)}반음 <IconAction label={`${variantLabel(variant)} 삭제`} icon="close" compact onClick={() => setForm((previous) => ({ ...previous, variants: removeVariant(previous.variants, variant) }))} /></Badge></li>)}</ul></div>
      <div className="space-y-3 rounded-xl bg-slate-50 p-4"><label className="flex items-center gap-2 text-sm font-semibold"><Checkbox.Line size={20} className={CHECKBOX_CLASS_NAME} checked={form.guide} onChange={(event) => setForm((previous) => ({ ...previous, guide: event.target.checked }))} />멜로디 가이드</label>
        {form.guide && <div className="flex flex-wrap items-center gap-3"><label htmlFor="guide-level" className="text-sm">음량</label><Slider id="guide-level" min={-30} max={6} step={0.5} value={form.guide_level_db} onValueChange={(value) => setForm((previous) => ({ ...previous, guide_level_db: value }))} formatValue={(value) => `${value} dB`} className="w-32" /><input className={`${control} w-20`} aria-label="가이드 음량 숫자" type="number" min={-30} max={6} step={0.5} value={form.guide_level_db} onChange={(event) => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setForm((previous) => ({ ...previous, guide_level_db: Math.max(-30, Math.min(6, value)) })) }} /><span className="text-sm">dB</span></div>}</div>
      <details className="rounded-xl border border-slate-200 p-4"><summary className="cursor-pointer text-sm font-semibold">고급</summary><div className="mt-4 space-y-3 text-sm"><fieldset><legend>MR 방식</legend><Radio.Group className="mt-2 flex flex-wrap gap-4"><Radio.Item name="mr-method" value="stems" checked={form.mr_method === 'stems'} onChange={() => setForm((previous) => ({ ...previous, mr_method: 'stems' }))}>{MR_METHODS.stems.label}</Radio.Item><Radio.Item name="mr-method" value="subtract" checked={form.mr_method === 'subtract'} onChange={() => setForm((previous) => ({ ...previous, mr_method: 'subtract' }))}>{MR_METHODS.subtract.label}</Radio.Item></Radio.Group><p className="mt-2 text-xs text-slate-500">{MR_METHODS[form.mr_method].hint}</p></fieldset><label className="flex items-center gap-2"><Checkbox.Line size={20} className={CHECKBOX_CLASS_NAME} checked={form.save_vocals} onChange={(event) => setForm((previous) => ({ ...previous, save_vocals: event.target.checked }))} />분리한 보컬도 저장</label></div></details>
      <div className="space-y-2"><div className="flex items-center gap-3"><span className="text-sm font-semibold">저장 폴더</span><Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => void chooseFolder()}>폴더 선택</Button></div><p className="break-all text-xs text-slate-500">{form.output_dir || '저장 폴더를 선택해 주세요.'}</p>{writeHelp && <WriteHelpView help={writeHelp} />}</div>
    </fieldset>
    {mp4Selected && reason && <p className="text-xs text-slate-500">{reason.message} {reason.settings && <Button type="button" appearance="link" color="inherit" onClick={onPrepare}>환경 설정</Button>}</p>}
    <p className="text-xs text-slate-500">파일 이름은 자동으로 정하며, 같은 이름이 있으면 번호를 붙입니다.</p>
    {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
    {problem && <p className="text-sm text-slate-600">{problem}</p>}
    {actionsTarget ? createPortal(exportButton, actionsTarget) : exportButton}
  </section>
}
