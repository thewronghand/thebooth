import { Button, Tooltip } from '@thewrong/ui'
import { IconAction } from '@/features/songs/IconAction'
import { canBeSoundOnly } from '@/features/songs/songSetup'
import { PullProgress } from './PullProgress'
import type { PullPhase } from './pullPhase'

interface Props { name: string; phase: PullPhase; onResume: () => void; onWithoutVideo: () => void; onCancel: () => void }

export function VideoWaitPanel({ name, phase, onResume, onWithoutVideo, onCancel }: Props) {
  const failure = phase.kind === 'failed' ? phase.message : phase.kind === 'idle' ? '영상 처리 도구 받기가 멈췄습니다.' : null
  return <section aria-label="넣기를 기다리는 영상" className="@container rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-left text-sm">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <p className="min-w-0 flex-1 font-semibold break-all">{name}</p>
      <span className="@2xl:order-last"><IconAction label="취소" ariaLabel={`${name} 넣기 취소`} icon="close" compact onClick={onCancel} /></span>
      {failure !== null
        ? <div className="flex min-w-0 basis-full flex-wrap items-center justify-end gap-2 @2xl:flex-2 @2xl:flex-nowrap">
          <p role="alert" className="min-w-0 basis-full break-words text-rose-700 @2xl:flex-1">{failure}</p>
          {canBeSoundOnly(name) && <Tooltip content="소리만 넣어요. 이 프로젝트에서는 나중에도 영상을 쓸 수 없어요"><Button size="small" variant="secondary" appearance="outlined" className="shrink-0" onClick={onWithoutVideo}>영상 없이 넣기</Button></Tooltip>}
          <Button size="small" variant="secondary" appearance="outlined" className="shrink-0" onClick={onResume}>이어 받기</Button>
        </div>
        : <div className="flex min-w-0 basis-full items-center gap-3 @2xl:flex-2">
          <span role="status" className="shrink-0">{phase.kind === 'waiting' ? '영상 처리 도구를 기다리는 중' : '영상 처리 도구를 받는 중'}</span>
          <PullProgress phase={phase} label="영상 처리 도구 받기 진행률" />
        </div>}
    </div>
  </section>
}
