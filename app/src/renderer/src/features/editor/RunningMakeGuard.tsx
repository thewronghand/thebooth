import { useRef } from 'react'
import { useChoice } from '@/components/useChoice'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'
import type { LeaveDecision, LeaveGuardRegistration, LeaveReason, RegisterLeaveGuard } from './leaveGuards'

interface Props {
  job: string | null
  label?: '만들기' | '곡 처리'
  registerLeaveGuard?: RegisterLeaveGuard
  onCancel: (job: string) => void
}

export function RunningMakeGuard({ job, label = '만들기', registerLeaveGuard, onCancel }: Props) {
  const { choose, cancel: dismiss, dialog } = useChoice<'leave' | 'cancel-job'>()
  const cancelOnLeave = useRef<string | null>(null)
  const registration = useRef<LeaveGuardRegistration | null>(null)
  async function ask(reason: LeaveReason): Promise<LeaveDecision> {
    cancelOnLeave.current = null
    if (job === null) return true
    const asked = job
    const choice = await choose(reason === 'close'
      ? { title: `${label} 진행 중`, message: `${label}가 진행 중이에요. 창을 닫으면 앱이 종료되어 ${label}가 중단돼요.`, cancelLabel: '계속 보기', options: [{ value: 'leave', label: '닫기', primary: true }] }
      : { title: `${label} 진행 중`, message: `${label}가 진행 중이에요. 이동해도 작업은 계속돼요.`, cancelLabel: '계속 보기', options: [{ value: 'cancel-job', label: `${label} 취소하고 이동` }, { value: 'leave', label: '이동', primary: true }] })
    if (choice === null) return false
    if (choice === 'cancel-job') cancelOnLeave.current = asked
    return true
  }
  function left(): void {
    const target = cancelOnLeave.current
    cancelOnLeave.current = null
    if (target !== null && target === job) onCancel(target)
  }
  const latest = useLatestRef({ ask, left, running: job !== null })
  useAbortableEffect((signal) => {
    const registered = registerLeaveGuard?.({ ask: (reason) => latest.current.ask(reason), onLeave: () => latest.current.left(), unsaved: () => latest.current.running }) ?? null
    registration.current = registered
    signal.addEventListener('abort', () => { registered?.(); registration.current = null })
  }, [registerLeaveGuard, latest])
  useApplyEffect(() => registration.current?.changed(), [job])
  useReleaseEffect(dismiss, [job, dismiss])
  return dialog
}
