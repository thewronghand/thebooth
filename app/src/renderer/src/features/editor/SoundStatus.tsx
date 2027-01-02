import { Button } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { Spinner } from '@/components/Spinner'
import { CopyErrorInfo } from '@/features/errors/CopyErrorInfo'
import { IconAction } from '@/features/songs/IconAction'
import type { SoundState } from './soundState'

interface Props {
  state: SoundState | null
  busy: boolean
  onCancel: () => void
  onRetry: () => void
}

const ENDED = { done: '곡 처리 완료', failed: '곡 처리 실패', cancelled: '곡 처리 취소됨' } as const

export function SoundStatus({ state, busy, onCancel, onRetry }: Props) {
  const active = state?.phase === 'active' ? state : null
  const label = state && (state.phase === 'active' ? state.label : ENDED[state.phase])
  const error = state && 'error' in state ? state.error : null
  return <div data-sound-status className={state ? 'flex min-h-8 flex-wrap items-center gap-2 text-sm text-slate-600' : 'm-0'}>
    {active && <Spinner />}
    {state?.phase === 'done' && <Icon name="check" size={16} aria-hidden="true" className="text-emerald-600" />}
    {/* 외부 제약: 스크린 리더는 새로 생긴 live region을 읽지 않을 수 있다. */}
    <span role="status">{label}</span>
    {active && active.progress !== null && <span data-sound-progress className="tabular-nums">{Math.round(active.progress * 100)}%</span>}
    {error && <span role="alert" className="min-w-0 break-words text-rose-700">{error}</span>}
    {state?.phase === 'failed' && <CopyErrorInfo dense />}
    {active && <IconAction label="취소" ariaLabel="곡 처리 취소" icon="close" danger dense disabled={active.cancelling} reason={active.cancelling ? '취소하는 중…' : null} onClick={onCancel} />}
    {(state?.phase === 'failed' || state?.phase === 'cancelled') && <Button size="small" variant="secondary" appearance="outlined" disabled={busy} onClick={onRetry}>다시 시도</Button>}
  </div>
}
