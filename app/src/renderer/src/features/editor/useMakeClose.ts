import type { RefObject } from 'react'
import { useRunningCloseToast } from '@/components/runningCloseToast'
import type { useConfirm } from '@/components/useConfirm'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { LeaveDecision, LeaveReason, RegisterLeaveGuard } from './leaveGuards'
import { useMakeLeaveGuard } from './useMakeLeaveGuard'

interface Options {
  requestRef: RefObject<boolean>
  lyricsSubmittingRef: RefObject<boolean>
  submitting: boolean
  pending: boolean
  visible: boolean
  dirty: boolean
  working: string | null
  confirm: ReturnType<typeof useConfirm>['confirm']
  registerLeaveGuard?: RegisterLeaveGuard
  onCancel: () => void
  onLeave: () => void
}

export function useMakeClose({ requestRef, lyricsSubmittingRef, submitting, pending, visible, dirty, working, confirm, registerLeaveGuard, onCancel, onLeave }: Options): () => void {
  const warnCloseWhileRunning = useRunningCloseToast(working !== null)
  const busy = () => lyricsSubmittingRef.current || submitting || pending || requestRef.current
  function leaveBlocked(): string | null {
    if (lyricsSubmittingRef.current) return '가사를 저장하는 중이라 지금은 이동할 수 없어요. 저장이 끝난 뒤 다시 시도해 주세요.'
    if (pending || submitting) return '요청을 처리하는 중이라 지금은 이동할 수 없어요. 잠시 후 다시 시도해 주세요.'
    return requestRef.current ? '' : null
  }
  async function confirmLeave(reason: LeaveReason = 'navigate'): Promise<LeaveDecision> {
    const close = reason === 'close'
    const blocked = leaveBlocked()
    if (blocked !== null) return { blocked }
    return !dirty || await confirm({ title: '만들기 닫기', message: `저장하지 않은 가사가 있습니다. 버리고 ${close ? '닫을까요?' : '이동할까요?'}`, action: close ? '버리고 닫기' : '버리고 이동' })
  }
  useMakeLeaveGuard(registerLeaveGuard, { blocked: leaveBlocked, ask: confirmLeave, busy, unsaved: dirty })
  const stillWorking = useLatestRef(working !== null)
  async function leave(cancelsJob: boolean): Promise<void> {
    if (busy() || !visible) return
    requestRef.current = true
    try {
      if (dirty && !await confirm({ title: '만들기 닫기', message: '저장하지 않은 가사가 있습니다. 닫을까요?', action: '닫기' })) return
      if (cancelsJob && stillWorking.current) onCancel()
      onLeave()
    } finally { requestRef.current = false }
  }
  const latestLeave = useLatestRef(leave)
  return () => {
    if (busy() || !visible) return
    if (working === null) { void leave(false); return }
    let cancelsJob = false
    warnCloseWhileRunning({ label: working, onClose: () => void latestLeave.current(cancelsJob), onCancelJob: () => { cancelsJob = true } })
  }
}
