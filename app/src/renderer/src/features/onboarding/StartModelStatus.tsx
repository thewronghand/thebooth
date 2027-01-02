import { Button } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { ONBOARDING_COPY } from './modelCopy'
import { PullProgress } from './PullProgress'
import { useModelPulls } from './useModelPulls'

function FailedPull({ message, onResume }: { message: string; onResume: () => void }) {
  return <div role="alert" className="flex items-center gap-3 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">
    <span className="min-w-0 flex-1 break-words">{message}</span>
    <Button size="small" variant="secondary" appearance="outlined" className="shrink-0" onClick={onResume}>이어 받기</Button>
  </div>
}

export function StartModelStatus({ onPrepare, videoWait }: { onPrepare: () => void; videoWait?: ReactNode }) {
  const { loaded, error, pending, pulls, resume } = useModelPulls()
  if (!loaded) return <>{videoWait}{!videoWait && error && pending.length > 0 && <FailedPull message={error} onResume={resume} />}</>
  const left = pulls.filter((pull) => pull.pending && !(videoWait && pull.name === 'ffmpeg'))
  const current = left.find(({ phase }) => phase.kind === 'running') ?? left.find(({ phase }) => phase.kind === 'waiting')
  const vocal = pulls.find(({ name }) => name === 'htdemucs')
  const vocalMissing = !vocal || (!vocal.pending && (vocal.phase.kind === 'idle' || vocal.phase.kind === 'failed'))
  return <>
    {videoWait}
    {current && <div className="flex items-center gap-3 rounded-xl bg-slate-50 px-4 py-3 text-sm">
      <span className="shrink-0">{ONBOARDING_COPY[current.name].subject}{current.phase.kind === 'running' && ' 받는 중'}</span>
      <PullProgress phase={current.phase} label={`${ONBOARDING_COPY[current.name].subject} 받기 진행률`} />
    </div>}
    {left.map(({ name, phase }) => phase.kind === 'failed' && <FailedPull key={name} message={`${ONBOARDING_COPY[name].subject}: ${phase.message}`} onResume={resume} />)}
    {vocalMissing && <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">기본 분리 모델이 없습니다. <Button type="button" appearance="link" color="inherit" className="font-semibold" onClick={onPrepare}>환경 설정에서 받기</Button></div>}
  </>
}
