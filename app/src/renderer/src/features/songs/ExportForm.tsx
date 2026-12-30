import { Badge, Button, Checkbox, DecimalInput, Input, Radio, Select, Slider, type SelectOption } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import { InfoTip } from '@/components/InfoTip'
import { LockTip } from '@/components/LockTip'
import { ReasonButton } from '@/components/ReasonButton'
import { Spinner } from '@/components/Spinner'
import { WriteHelpView } from '@/components/WriteHelpView'
import { TASTE_SECONDS } from '@/features/editor/tasteSegment'
import { splitLayout } from '@/features/editor/monitorSettings'
import { subtitlesDrawOutlines } from '@/features/editor/outlines'
import { LAYOUT_NAMES, splitViews, visualizerLabel, visualizerSlots } from '@/features/editor/visualizer'
import { visualizerStyle } from '@/features/theme/visualizerStyle'
import type { WriteHelp } from '@/lib/folderCheck'
import type { Api, BoxTone, ExportRequest, ExportSettings, Gender, Model, Song, Variant } from '@/lib/api'
import { IconAction } from './IconAction'
import { MR_METHODS, PRACTICE_FILE_LABEL, addVariant, boxEnabled, exportProblem, exportRequest, genderFromValue, genderName, hasNotes, madePerKey, removeVariant, screenProblem, screenThemeSummary, selectedBackground, showsScreen, signedSemitones, toggleFormat, totalSemitones, variantLabel } from './songLogic'
import { useGuidePreview, type GuidePreviewSettings } from './useGuidePreview'
import { bridge } from '@/lib/bridge'

const heading = 'text-sm font-semibold'
// 외부 제약: @thewrong/ui Select는 빈 값을 '선택 안 함'으로 다룬다.
const GENDER_OPTIONS: SelectOption[] = [
  { value: 'none', label: '전환 없음' }, { value: 'm2f', label: '남→여 (+5)' }, { value: 'f2m', label: '여→남 (-5)' }
]
const BOX_TONES: Record<BoxTone, string> = { dark: '어두운', light: '밝은', auto: '배경에 맞춘' }
const PRACTICE_FILE_HINT = '폰 앱에서 키를 바꿔 가며 연습하는 파일로, 곡마다 하나만 만듭니다. 처음 열 때는 키 목록의 첫 번째 키로 시작합니다.'
const NO_VARIANT: Variant = { key: 0, gender: null }
const keepTypedMinus = (db: number): number | string => Object.is(db, -0) ? '-0' : db

function FormatOption({ checked, disabled, onChange, children }: { checked: boolean; disabled: boolean; onChange: (checked: boolean) => void; children: ReactNode }) {
  return <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-surface px-3 py-2.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary-subtle has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50"><Checkbox.Line size={20} checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />{children}</label>
}

function VariantTag({ variant, onRemove }: { variant: Variant; onRemove: () => void }) {
  const gender = genderName(variant.gender)
  return <Badge variant="weak" color="primary" className="gap-1">
    {gender && <Badge size="xsmall" variant="weak" color="neutral">{gender}</Badge>}
    {variant.key !== 0 && <Badge size="xsmall" variant="weak" color="neutral">{signedSemitones(variant.key)}</Badge>}
    {!gender && variant.key === 0 && '원키'}
    {gender && <Badge size="xsmall" variant="weak" color="primary" className="border-primary bg-transparent text-primary">총 {signedSemitones(totalSemitones(variant))}</Badge>}
    <IconAction label={`${variantLabel(variant)} 삭제`} icon="close" compact onClick={onRemove} />
  </Badge>
}

interface Props {
  song: Song
  models: Model[] | null
  busy: boolean
  exportBlocked?: boolean
  onPrepare: () => void
  onExport: (form: ExportRequest) => void
  value: ExportSettings
  onChange: Dispatch<SetStateAction<ExportSettings>>
  actionsTarget?: HTMLElement | null
  checkFolder?: (path: string) => Promise<WriteHelp | null>
  api?: Api
  previewStart?: number
  onBeforePreview?: () => void
}

export function ExportForm({ song, models, busy, exportBlocked = false, onPrepare, onExport, value: form, onChange: setForm, actionsTarget, checkFolder, api, previewStart = 0, onBeforePreview }: Props) {
  const [key, setKey] = useState(0)
  const [gender, setGender] = useState<Gender>(null)
  const [error, setError] = useState<string | null>(null)
  const [writeHelp, setWriteHelp] = useState<WriteHelp | null>(null)
  const preview = useGuidePreview(api, song.id, previewStart, () => onBeforePreview?.())
  const lyricsReady = song.has_lyrics && song.status.alignment === 'ready'
  const needsLyrics = lyricsReady && form.lyrics !== false
  const reason = screenProblem(song, models, 'mp4', needsLyrics)
  const practiceReason = screenProblem(song, models, 'boothplay', needsLyrics)
  const normalizedForm = !song.source?.video && form.background === 'source' ? { ...form, background: null } : form
  const effectiveForm = lyricsReady ? normalizedForm : { ...normalizedForm, lyrics: false }
  const problem = exportProblem(song, effectiveForm, models)
  const made = song.status.separation === 'ready'
  const mp4Selected = effectiveForm.formats.includes('mp4')
  const mp4Locked = !mp4Selected && reason ? reason.message : null
  const practiceSelected = effectiveForm.formats.includes('boothplay')
  const practiceLocked = !practiceSelected && practiceReason ? practiceReason.message : null
  const lyricsLocked = lyricsReady ? null : song.has_lyrics ? "가사 정렬이 끝나지 않아 가사 없이 내보냅니다. 편집기 '가사' 탭에서 고칠 수 있습니다." : "가사는 편집기 '가사' 탭에서 넣을 수 있습니다."
  const selected = selectedBackground(normalizedForm, song)
  const backgroundLabel = selected === 'source' ? '원본 영상' : selected === 'image' ? '배경 이미지' : '단색'
  const layout = splitLayout({ layout: form.layout, background: selected })
  const boxed = boxEnabled(form, selected !== 'solid')
  const boxTone = BOX_TONES[form.box_tone ?? 'dark']
  const boxLabel = layout ? form.box_tone === 'light' || form.box_tone === 'auto' ? '라이트' : '다크' : boxed ? `${boxTone} 박스 ${form.box_opacity}%` : '박스 없음'
  const views = { ...visualizerSlots(form), ...splitViews(layout, form) }
  const visualizer = visualizerLabel(views)
  const visualizerSummary = layout || boxed ? visualizer : `${visualizer}(${boxTone} 바탕 ${form.box_opacity}%)`
  const lyricScale = form.lyric_scale ?? 100
  const total = totalSemitones({ key, gender })
  const first = form.variants[0] ?? NO_VARIANT
  const fileSuffix = form.variants.length && madePerKey(form) ? `- ${variantLabel(first)}${form.variants.length > 1 ? ` 외 ${form.variants.length - 1}개` : ''}` : null
  const guideReady = hasNotes(song)
  const withLyrics = lyricsReady && form.lyrics !== false
  const withVisualizer = visualizer !== '' && hasNotes(song)
  const themeSummary = layout || withLyrics || withVisualizer || form.title_card ? screenThemeSummary(form, withVisualizer || subtitlesDrawOutlines({ layout, background: selected, box: boxed && withLyrics, views, off: form.outlines_off ?? [] })) : null
  const previewSettings = (patch: Partial<GuidePreviewSettings> = {}): GuidePreviewSettings => ({ variant: first, mr_method: form.mr_method, guide_db: form.guide_level_db, ...patch })
  async function chooseFolder(): Promise<void> {
    try {
      const folder = await bridge().openFolder()
      if (!folder) return
      const failure = checkFolder ? await checkFolder(folder) : null
      setWriteHelp(failure)
      if (!failure) setForm((previous) => ({ ...previous, output_dir: folder, output_dir_picked: true }))
    } catch { setError('저장 폴더를 선택하지 못했습니다.') }
  }
  function add(): void {
    const next = addVariant(form.variants, { key, gender })
    setForm((previous) => ({ ...previous, variants: next.variants }))
    setError(next.error)
  }
  function setGuideLevel(db: number): void {
    setForm((previous) => ({ ...previous, guide_level_db: db }))
    preview.retune(previewSettings({ guide_db: db }))
  }
  function setGuide(on: boolean): void {
    setForm((previous) => ({ ...previous, guide: on }))
    if (!on) preview.stop()
  }
  function setMethod(method: ExportSettings['mr_method']): void {
    setForm((previous) => ({ ...previous, mr_method: method }))
    preview.retune(previewSettings({ mr_method: method }))
  }
  const exportButton = <ReasonButton type="button" disabled={busy || exportBlocked || Boolean(problem)} reason={problem} onClick={() => { preview.stop(); onExport(exportRequest(effectiveForm, visualizerStyle(form.screen_theme ?? undefined))) }}>내보내기</ReasonButton>
  return <section className="space-y-5">
    <fieldset disabled={busy || !made} className="space-y-5 disabled:opacity-60">
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="출력 형식">
          <LockTip fill reason={mp4Locked}><FormatOption checked={mp4Selected} disabled={mp4Locked !== null} onChange={(on) => setForm((previous) => ({ ...previous, formats: toggleFormat(previous.formats, 'mp4', on) }))}>영상 (MP4)</FormatOption></LockTip>
          <FormatOption checked={form.formats.includes('mp3')} disabled={false} onChange={(on) => setForm((previous) => ({ ...previous, formats: toggleFormat(previous.formats, 'mp3', on) }))}>음성 (MP3)</FormatOption>
          <div className="relative col-span-2">
            <LockTip fill reason={practiceLocked}><FormatOption checked={practiceSelected} disabled={practiceLocked !== null} onChange={(on) => setForm((previous) => ({ ...previous, formats: toggleFormat(previous.formats, 'boothplay', on) }))}>{PRACTICE_FILE_LABEL}</FormatOption></LockTip>
            <span className="absolute top-1/2 right-3 flex -translate-y-1/2"><InfoTip label={`${PRACTICE_FILE_LABEL} 설명`} description={PRACTICE_FILE_HINT} /></span>
          </div>
        </div>
        {reason?.settings && <p className="text-xs text-slate-500"><Button type="button" appearance="link" color="inherit" onClick={onPrepare}>환경 설정</Button></p>}
      </div>
      <fieldset disabled={!showsScreen(effectiveForm)} aria-label="영상 설정" className="space-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm disabled:opacity-50">
        <LockTip fill reason={lyricsLocked}><label className={`flex items-center gap-2 ${lyricsLocked ? 'text-slate-400' : ''}`}><Checkbox.Line size={20} checked={withLyrics} disabled={lyricsLocked !== null} onChange={(event) => setForm((previous) => ({ ...previous, lyrics: event.target.checked }))} />가사 포함</label></LockTip>
        <p>{form.resolution.replace('x', '×')}{layout && ` · ${LAYOUT_NAMES[layout]}`} · {backgroundLabel}{(layout || withLyrics || withVisualizer) && ` · ${boxLabel}`}{themeSummary && ` · ${themeSummary}`}{withLyrics && lyricScale !== 100 && ` · 가사 ${lyricScale}%`}{withLyrics && form.ruby && song.has_ruby && ' · 루비'}{withLyrics && form.countdown && ' · 카운트다운'}{form.title_card && ' · 곡 정보 카드'}{withVisualizer && ` · ${visualizerSummary}`}</p>
      </fieldset>
      <div className="space-y-3"><h3 className={heading}>키 목록</h3><div className="flex items-center gap-2">
        <Button type="button" size="small" variant="secondary" appearance="outlined" aria-label="키 한 반음 낮추기" disabled={key <= -12} onClick={() => setKey((value) => value - 1)}>-</Button><output aria-label="키 단계" className="w-8 text-center text-sm">{signedSemitones(key)}</output><Button type="button" size="small" variant="secondary" appearance="outlined" aria-label="키 한 반음 높이기" disabled={key >= 12} onClick={() => setKey((value) => value + 1)}>+</Button>
        <Select id="export-gender" aria-label="남녀 전환" variant="box" size="small" containerProps={{ className: 'w-36' }} value={gender ?? 'none'} disabled={busy || !made} options={GENDER_OPTIONS} onValueChange={(value) => setGender(genderFromValue(value === 'none' ? '' : value))} />
        <span className="whitespace-nowrap text-sm text-slate-600">최종 {signedSemitones(total)}반음</span>
        <Button type="button" size="small" variant="secondary" appearance="outlined" className="ml-auto" leadingIcon={<Icon name="plus" size={14} aria-hidden="true" />} onClick={add}>키 추가</Button>
      </div><ul className="flex flex-wrap gap-2">{form.variants.map((variant) => <li key={`${variant.gender}:${variant.key}`}><VariantTag variant={variant} onRemove={() => setForm((previous) => ({ ...previous, variants: removeVariant(previous.variants, variant) }))} /></li>)}</ul></div>
      <div className="space-y-2 rounded-xl bg-slate-50 px-4 py-3"><div className="flex items-center gap-3"><label className="flex items-center gap-2 text-sm font-semibold"><Checkbox.Line size={20} checked={form.guide} onChange={(event) => setGuide(event.target.checked)} />멜로디 가이드</label>
        <fieldset disabled={!form.guide} className="ml-auto flex items-center gap-2 disabled:opacity-50"><label htmlFor="guide-level" className="text-sm">음량</label><Slider id="guide-level" min={-30} max={6} step={0.5} snapPoints={[0]} value={form.guide_level_db} onValueChange={setGuideLevel} formatValue={(value) => `${value} dB`} className="w-28" /><DecimalInput variant="box" size="small" containerProps={{ className: 'w-20' }} aria-label="가이드 음량 숫자" allowNegative decimalPlaces={1} min={-30} max={6} step={0.5} value={keepTypedMinus(form.guide_level_db)} onValueChange={(value) => setGuideLevel(Number(value))} /><span className="text-sm">dB</span>
          {api && (preview.state === 'idle' ? <IconAction label="가이드 음량 미리듣기" description={`첫 번째 키로 ${TASTE_SECONDS}초를 들려줘요.`} icon="play" disabled={!guideReady} reason={guideReady ? null : '가이드에 사용할 음표가 없습니다.'} onClick={() => preview.play(previewSettings())} /> : <>{preview.state === 'loading' && <Spinner />}<IconAction label="미리듣기 멈춤" icon="stop" onClick={preview.stop} /></>)}
        </fieldset></div>
        {preview.error && <p className="text-sm text-rose-700" role="alert">{preview.error}</p>}
      </div>
      <fieldset className="space-y-2"><legend className={`${heading} mb-2`}>MR 방식</legend><Radio.Group className="space-y-2">{(['stems', 'subtract'] as const).map((method) => <Radio.Item key={method} name="mr-method" value={method} checked={form.mr_method === method} onChange={() => setMethod(method)} className="w-full"><span className="flex flex-col gap-0.5 whitespace-normal py-0.5"><span className="text-sm font-medium">{MR_METHODS[method].label}</span><span className="text-xs text-slate-500">{MR_METHODS[method].hint}</span></span></Radio.Item>)}</Radio.Group>
        <label className="flex items-center gap-2 pt-1 text-sm"><Checkbox.Line size={20} checked={form.save_vocals} onChange={(event) => setForm((previous) => ({ ...previous, save_vocals: event.target.checked }))} />분리한 보컬도 저장</label></fieldset>
      <div className="space-y-2">
        <div className="flex items-baseline gap-2"><label htmlFor="export-file-name" className={heading}>파일 이름</label>{fileSuffix && <span id="export-file-suffix" className="text-xs text-slate-500">{fileSuffix}</span>}</div>
        <label htmlFor="export-file-name" className="relative block"><Icon name="pencil" aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" /><Input id="export-file-name" variant="box" size="small" className="pl-9" aria-describedby={fileSuffix ? 'export-file-suffix' : undefined} value={form.file_name ?? ''} placeholder={song.title} onChange={(event) => { const next = event.target.value; setForm((previous) => ({ ...previous, file_name: next })) }} /></label>
      </div>
      <div className="space-y-2"><div className="flex items-center gap-3"><span className={heading}>저장 폴더</span><Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => void chooseFolder()}>폴더 선택</Button></div><p className="break-all text-xs text-slate-500">{form.output_dir || '정하지 않음'}</p>{writeHelp && <WriteHelpView help={writeHelp} />}</div>
    </fieldset>
    {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
    {actionsTarget ? createPortal(exportButton, actionsTarget) : exportButton}
  </section>
}
