import { Checkbox, DecimalInput, Slider } from '@thewrong/ui'
import { Spinner } from '@/components/Spinner'
import { TASTE_SECONDS } from '@/features/editor/tasteSegment'
import type { ExportSettings } from '@/lib/api'
import type { SetExport } from './exportSection'
import { IconAction } from './IconAction'
import { previewTracks } from './songLogic'
import type { useGuidePreview } from './useGuidePreview'

const keepTypedMinus = (db: number): number | string => Object.is(db, -0) ? '-0' : db

function playProblem(ready: boolean, form: ExportSettings): string | null {
  if (!ready) return '가이드에 사용할 음표가 없습니다.'
  return previewTracks(form).length ? null : '보컬이나 MR을 먼저 선택해 주세요.'
}

interface Props {
  form: ExportSettings
  setForm: SetExport
  ready: boolean
  preview: ReturnType<typeof useGuidePreview> | null
}

export function ExportGuide({ form, setForm, ready, preview }: Props) {
  const problem = playProblem(ready, form)
  function setLevel(db: number): void {
    setForm((previous) => ({ ...previous, guide_level_db: db }))
    preview?.retune({ guide_db: db })
  }
  function setGuide(on: boolean): void {
    setForm((previous) => ({ ...previous, guide: on }))
    if (!on) preview?.stop()
  }
  return <div className="space-y-3">
    <label className="flex items-center gap-2 font-semibold"><Checkbox.Line size={20} checked={form.guide} onChange={(event) => setGuide(event.target.checked)} />멜로디 가이드</label>
    <fieldset disabled={!form.guide} className="flex items-center gap-2 disabled:opacity-50">
      <label htmlFor="guide-level">음량</label>
      <Slider id="guide-level" min={-30} max={6} step={0.5} snapPoints={[0]} value={form.guide_level_db} onValueChange={setLevel} formatValue={(value) => `${value} dB`} className="min-w-0 flex-1" />
      <DecimalInput variant="box" size="small" containerProps={{ className: 'w-20' }} aria-label="가이드 음량 숫자" allowNegative decimalPlaces={1} min={-30} max={6} step={0.5} showStepButtons value={keepTypedMinus(form.guide_level_db)} onValueChange={(value) => setLevel(Number(value))} />
      <span>dB</span>
      {preview && (preview.state === 'idle'
        ? <IconAction label="가이드 음량 미리듣기" description={`첫 번째 키로 ${TASTE_SECONDS}초를 들려줘요.`} icon="play" disabled={problem !== null} reason={problem} onClick={preview.play} />
        : <>{preview.state === 'loading' && <Spinner />}<IconAction label="미리듣기 멈춤" icon="stop" onClick={preview.stop} /></>)}
    </fieldset>
    {preview?.error && <p className="text-rose-700" role="alert">{preview.error}</p>}
  </div>
}
