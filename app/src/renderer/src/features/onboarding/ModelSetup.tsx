import { Button } from '@thewrong/ui'
import { AppIcon } from '@/components/AppIcon'
import { formatSize } from '@/features/prepare/modelDisplay'
import { ONBOARDING_COPY } from './modelCopy'
import { PullProgress } from './PullProgress'
import { useModelPulls, type ModelPull } from './useModelPulls'

function ModelCard({ pull: { name, model, phase }, onResume }: { pull: ModelPull; onResume: () => void }) {
  const { title, description } = ONBOARDING_COPY[name]
  return <li className="space-y-3 rounded-xl border border-slate-200 p-4">
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="shrink-0 text-sm font-semibold">{title}</h3>
        <span className="min-w-0 text-right text-xs text-slate-500">{name} · {formatSize(model.size)}</span>
      </div>
      <p className="text-sm text-slate-600">{description}</p>
    </div>
    {phase.kind === 'failed'
      ? <div className="flex items-center gap-3">
        <p role="alert" className="min-w-0 flex-1 text-sm break-words text-rose-700">{phase.message}</p>
        <Button size="small" variant="secondary" appearance="outlined" className="shrink-0" aria-label={`${title} 이어 받기`} onClick={onResume}>이어 받기</Button>
      </div>
      : <PullProgress phase={phase} label={`${title} 받기 진행률`} />}
  </li>
}

export function ModelSetup({ onStart }: { onStart: () => void }) {
  const { loaded, error, pulls, resume } = useModelPulls()
  return <section aria-label="모델 받기">
    <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-slate-200 bg-surface px-8 py-5">
      <AppIcon className="size-10 shrink-0" />
      <h1 className="min-w-0 flex-1 text-xl font-bold">thebooth</h1>
    </header>
    <div className="space-y-4 px-8 py-6">
      <h2 className="text-lg font-bold">모델 받기</h2>
      {!loaded && !error && <p className="text-sm text-slate-500" role="status">모델 목록을 불러오는 중…</p>}
      {!loaded && error && <div className="flex flex-wrap items-center gap-3 text-sm text-rose-700" role="alert">
        <span>{error}</span><Button size="small" variant="secondary" appearance="outlined" onClick={resume}>다시 불러오기</Button>
      </div>}
      {pulls.length > 0 && <ul className="space-y-3">{pulls.map((pull) => <ModelCard key={pull.name} pull={pull} onResume={resume} />)}</ul>}
      <Button className="w-full" onClick={onStart}>시작하기</Button>
    </div>
  </section>
}
