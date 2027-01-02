import { Button, Tooltip } from '@thewrong/ui'
import { IconAction } from '@/features/songs/IconAction'
import { PullProgress } from './PullProgress'
import type { PullPhase } from './pullPhase'

interface Props { name: string; phase: PullPhase; onResume: () => void; onWithoutVideo: () => void; onCancel: () => void }

export function VideoWaitPanel({ name, phase, onResume, onWithoutVideo, onCancel }: Props) {
  const failure = phase.kind === 'failed' ? phase.message : phase.kind === 'idle' ? '영상 처리 도구 받기가 멈췄습니다.' : null
  return <section aria-label="넣기를 기다리는 영상" className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-left text-sm">
    <div className="flex items-center gap-3">
      <p className="min-w-0 flex-1 font-semibold break-all">{name}</p>
      <IconAction label="취소" ariaLabel={`${name} 넣기 취소`} icon="close" compact onClick={onCancel} />
    </div>
    {failure !== null
      ? <>
        <p role="alert" className="break-words text-rose-700">{failure}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Tooltip content="소리만 넣어요. 영상은 나중에 음원을 다시 넣어야 보여요"><Button size="small" variant="secondary" appearance="outlined" onClick={onWithoutVideo}>영상 없이 넣기</Button></Tooltip>
          <Button size="small" variant="secondary" appearance="outlined" onClick={onResume}>이어 받기</Button>
        </div>
      </>
      : <div className="flex items-center gap-3">
        <span role="status" className="shrink-0">{phase.kind === 'waiting' ? '영상 처리 도구를 기다리는 중' : '영상 처리 도구를 받는 중'}</span>
        <PullProgress phase={phase} label="영상 처리 도구 받기 진행률" />
      </div>}
  </section>
}
