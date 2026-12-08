import { useRef } from 'react'
import { useChoice } from '@/components/useChoice'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { LeaveDecision, LeaveReason, RegisterLeaveGuard } from './leaveGuards'

interface Props {
  running: boolean
  registerLeaveGuard?: RegisterLeaveGuard
  onCancel: () => void
}

export function RunningMakeGuard({ running, registerLeaveGuard, onCancel }: Props) {
  const { choose, dialog } = useChoice<'leave' | 'cancel-job'>()
  const cancelOnLeave = useRef(false)
  async function ask(reason: LeaveReason): Promise<LeaveDecision> {
    cancelOnLeave.current = false
    if (!running) return true
    const choice = await choose(reason === 'close'
      ? { title: '만들기 진행 중', message: '만들기가 진행 중이에요. 창을 닫으면 앱이 종료되어 만들기가 중단돼요.', cancelLabel: '계속 보기', options: [{ value: 'leave', label: '닫기', primary: true }] }
      : { title: '만들기 진행 중', message: '만들기가 진행 중이에요. 이동해도 작업은 계속돼요.', cancelLabel: '계속 보기', options: [{ value: 'cancel-job', label: '만들기 취소하고 이동' }, { value: 'leave', label: '이동', primary: true }] })
    if (choice === null) return false
    cancelOnLeave.current = choice === 'cancel-job'
    return true
  }
  function left(): void {
    if (!cancelOnLeave.current) return
    cancelOnLeave.current = false
    onCancel()
  }
  const latest = useLatestRef({ ask, left })
  useAbortableEffect((signal) => {
    const registered = registerLeaveGuard?.({ ask: (reason) => latest.current.ask(reason), onLeave: () => latest.current.left() })
    if (registered) signal.addEventListener('abort', () => registered())
  }, [registerLeaveGuard, latest])
  return dialog
}
