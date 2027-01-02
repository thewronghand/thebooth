import { Button } from '@thewrong/ui'
import { ONBOARDING_COPY } from './modelCopy'
import { ALIGNER } from './onboardingMemory'
import { PullProgress } from './PullProgress'
import type { PullPhase } from './pullPhase'

const { subject } = ONBOARDING_COPY[ALIGNER]

interface Props { phase: PullPhase; unsaved?: boolean; onResume: () => void }

export function AlignWaitLine({ phase, unsaved = false, onResume }: Props) {
  const failure = phase.kind === 'failed' ? `${subject}: ${phase.message}` : phase.kind === 'idle' ? `${subject} 받기가 멈췄습니다.` : null
  if (failure !== null) return <div className="flex min-w-0 items-center gap-2 text-xs">
    <span role="alert" className="min-w-0 break-words text-rose-700">{failure}</span>
    <Button size="small" variant="secondary" appearance="outlined" className="shrink-0" aria-label={`${subject} 이어 받기`} onClick={onResume}>이어 받기</Button>
  </div>
  if (phase.kind === 'done') return <span role="status" className="text-xs">{unsaved ? '저장하지 않은 편집이 있어 가사 맞추기를 기다리는 중' : '가사 맞추기를 기다리는 중'}</span>
  return <div className="flex w-72 max-w-full items-center gap-2 text-xs">
    <span role="status" className="shrink-0">{subject}{phase.kind === 'running' && ' 받는 중'}</span>
    <PullProgress phase={phase} label={`${subject} 받기 진행률`} />
  </div>
}
