import { Button, Select } from '@thewrong/ui'
import type { Model, Song } from '@/lib/api'
import type { MakeForm, MakeModels } from './useMakeSetup'

interface Settings {
  song: Song
  models: Model[] | null
  modelsError?: string | null
  disabled: boolean
  onPrepare: () => void
}

export function makeSettings({ song, models, modelsError, disabled, onPrepare }: Settings, { form, chooseModel, choosePitch }: MakeForm, { installs, options, pitchOptions, missing }: MakeModels) {
  return <fieldset disabled={disabled} className="space-y-5">
    <p className="break-all text-sm text-slate-600">원곡: {song.source?.original_name ?? '없음'}</p>
    <section aria-labelledby="make-separation" className="space-y-3">
      <h3 id="make-separation" className="text-sm font-semibold">보컬 분리</h3>
      <Select id="make-model" variant="box" label="모델" labelOption="sustain" value={form.modelId} disabled={!models} options={options} onValueChange={chooseModel} />
    </section>
    <section aria-labelledby="make-pitch" className="space-y-3">
      <h3 id="make-pitch" className="text-sm font-semibold">음높이 추출</h3>
      <Select id="make-extractor" variant="box" label="모델" labelOption="sustain" value={form.pitchExtractor} disabled={!models} options={pitchOptions} onValueChange={(value) => choosePitch(value === 'rmvpe' ? 'rmvpe' : 'fcpe')} />
    </section>
    {installs.error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{installs.error}</p>}
    {/* 외부 제약: 스크린 리더는 새로 생긴 live region을 읽지 않을 수 있다. */}
    <span role="status" className="sr-only">{installs.announcement}</span>
    {(modelsError || !models || missing.length > 0) && <p className="rounded-lg bg-amber-50 p-3 text-sm" role={modelsError ? 'alert' : undefined}>{modelsError ?? (models ? `필요한 모델: ${missing.join(', ')}` : '모델 상태를 확인하는 중입니다.')} <Button appearance="link" color="inherit" onClick={onPrepare}>환경 설정</Button></p>}
  </fieldset>
}
