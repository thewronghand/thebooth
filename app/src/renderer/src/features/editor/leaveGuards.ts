/**
 * 편집기를 떠나기 전 확인 체인. 시작 화면 돌아가기·메뉴 새로 만들기·열기·닫기가 모두 이 체인을 거친다.
 * (T3의 .booth 저장 확인도 여기에 등록한다.)
 *
 * 두 단계로 나눈다.
 * - ask: 떠나도 되는지 등록 순서대로 묻는다. 하나라도 true가 아니면 거기서 멈추고 아무도 onLeave를 받지 않는다.
 *   부수효과(재생 멈춤 등)는 ask에 두지 않는다. 뒤 확인이 취소하면 되돌릴 수 없기 때문이다.
 * - onLeave: 모두 승인했을 때만 차례로 부른다.
 */
export type LeaveDecision = boolean | { blocked: string }
export interface LeaveGuard {
  /** true면 승인, false면 조용히 취소(이미 확인 창이 떠 있는 등), blocked면 이유를 안내하고 취소. */
  ask: () => Promise<LeaveDecision>
  onLeave?: () => void
}
export type RegisterLeaveGuard = (guard: LeaveGuard) => () => void

export function createLeaveGuards() {
  const guards = new Set<LeaveGuard>()
  return {
    register: ((guard) => {
      guards.add(guard)
      return () => { guards.delete(guard) }
    }) as RegisterLeaveGuard,
    /** 모두 승인하면 onLeave를 부르고 true. 아니면 처음 거절한 결정(false 또는 blocked)을 돌려준다. */
    async confirm(): Promise<LeaveDecision> {
      const current = [...guards]
      for (const guard of current) {
        const decision = await guard.ask()
        if (decision !== true) return decision
      }
      for (const guard of current) guard.onLeave?.()
      return true
    }
  }
}
