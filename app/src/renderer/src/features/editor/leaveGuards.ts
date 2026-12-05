/**
 * 편집기를 떠나기 전 확인 체인. 시작 화면 돌아가기·메뉴 새로 만들기·열기·닫기가 모두 이 체인을 거친다.
 * 등록 순서대로 묻고 하나라도 false면 떠나지 않는다. (T3의 .booth 저장 확인도 여기에 등록한다.)
 */
export type LeaveGuard = () => Promise<boolean>
export type RegisterLeaveGuard = (guard: LeaveGuard) => () => void

export function createLeaveGuards() {
  const guards = new Set<LeaveGuard>()
  return {
    register: ((guard) => {
      guards.add(guard)
      return () => { guards.delete(guard) }
    }) as RegisterLeaveGuard,
    async confirm(): Promise<boolean> {
      for (const guard of [...guards]) if (!await guard()) return false
      return true
    }
  }
}
