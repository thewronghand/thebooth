import { useRef } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { LeaveDecision, LeaveGuardRegistration, LeaveReason, RegisterLeaveGuard } from './leaveGuards'

interface MakeLeave {
  blocked: () => string | null
  ask: (reason?: LeaveReason) => Promise<LeaveDecision>
  busy: () => boolean
  unsaved: boolean
}

export function useMakeLeaveGuard(registerLeaveGuard: RegisterLeaveGuard | undefined, leave: MakeLeave): void {
  const registration = useRef<LeaveGuardRegistration | null>(null)
  const guards = useLatestRef({
    ...leave,
    flush: async () => leave.unsaved ? '만들기 창에서 저장하지 않은 가사는 프로젝트 파일에 들어가지 않았어요.' : null
  })
  useAbortableEffect((signal) => {
    const registered = registerLeaveGuard?.({ blocked: () => guards.current.blocked(), ask: (reason) => guards.current.ask(reason), beforeSave: () => guards.current.flush(), unsaved: () => guards.current.unsaved, busy: () => guards.current.busy() }) ?? null
    registration.current = registered
    signal.addEventListener('abort', () => { registered?.(); registration.current = null })
  }, [registerLeaveGuard, guards])
  useApplyEffect(() => registration.current?.changed(), [leave.unsaved])
}
