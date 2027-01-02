import { LockTip } from '@/components/LockTip'
import type { ExportSettings, ExportTrack } from '@/lib/api'
import { ExportCard } from './ExportCard'
import { ExportGuide } from './ExportGuide'
import { ExportKeys } from './ExportKeys'
import { HEADING, PANEL, PANEL_HEADER, type SetExport } from './exportSection'
import { madePerKey, toggleTrack } from './songLogic'
import type { useGuidePreview } from './useGuidePreview'

const TRACKS: readonly { value: ExportTrack; name: string; hint: string }[] = [
  { value: 'vocals', name: '보컬', hint: '분리한 노래 목소리' },
  { value: 'mr', name: 'MR', hint: '보컬을 뺀 반주' }
]

interface Props {
  form: ExportSettings
  setForm: SetExport
  onError: (message: string | null) => void
  guideReady: boolean
  preview: ReturnType<typeof useGuidePreview> | null
}

export function ExportSoundPanel({ form, setForm, onError, guideReady, preview }: Props) {
  const practiceOnly = form.formats.length > 0 && !madePerKey(form)
  function choose(track: ExportTrack, on: boolean): void {
    const tracks = toggleTrack(form.tracks, track, on)
    setForm((previous) => ({ ...previous, tracks }))
    if (tracks.length) preview?.retune({ tracks })
    else preview?.stop()
  }
  return <section aria-label="음성" className={`${PANEL} space-y-5`}>
    <div className="space-y-3">
      <div className={PANEL_HEADER}><h3 className={HEADING}>음성</h3></div>
      <LockTip fill reason={practiceOnly ? '폰용 연습 파일에는 보컬과 MR이 모두 들어갑니다.' : null}>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="내보낼 소리">
          {TRACKS.map(({ value, name, hint }) => <ExportCard key={value} name={name} hint={hint} checked={form.tracks.includes(value)} disabled={practiceOnly} onChange={(on) => choose(value, on)} />)}
        </div>
      </LockTip>
    </div>
    <ExportKeys variants={form.variants} setForm={setForm} onError={onError} />
    <ExportGuide form={form} setForm={setForm} ready={guideReady} preview={preview} />
  </section>
}
