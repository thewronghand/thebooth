/**
 * 편집기를 떠나기 전 확인 체인. 시작 화면 돌아가기·메뉴 새로 만들기·열기·닫기·창 닫기가 모두 이 체인을 거친다.
 *
 * 두 단계로 나눈다.
 * - ask: 떠나도 되는지 등록 순서대로 묻는다. 하나라도 true가 아니면 거기서 멈추고 아무도 onLeave를 받지 않는다.
 *   부수효과(재생 멈춤 등)는 ask에 두지 않는다. 뒤 확인이 취소하면 되돌릴 수 없기 때문이다.
 * - onLeave: 모두 승인했을 때만 차례로 부른다.
 *
 * .booth 저장 확인처럼 실제 저장(부수효과)이 따르는 확인은 등록하지 않고 confirm(last)로 맨 끝에 넘긴다.
 * 앞의 ask(저장 안 한 타이밍·가사 확인)가 모두 승인한 뒤에만 묻고 저장하므로, 저장한 뒤 뒤 확인이 취소하는 일이 없다.
 *
 * beforeSave: .booth 저장(Cmd/Ctrl+S) 직전에 부른다. 아직 서버에 반영하지 않은 편집을 반영하고,
 * 반영하지 못한 것이 있으면 안내 문구를 돌려준다(없으면 null).
 */
export type LeaveDecision = boolean | { blocked: string }
export interface LeaveGuard {
  /** true면 승인, false면 조용히 취소(이미 확인 창이 떠 있는 등), blocked면 이유를 안내하고 취소. */
  ask: () => Promise<LeaveDecision>
  onLeave?: () => void
  beforeSave?: () => Promise<string | null>
}
export type RegisterLeaveGuard = (guard: LeaveGuard) => () => void

export function createLeaveGuards() {
  const guards = new Set<LeaveGuard>()
  return {
    register: ((guard) => {
      guards.add(guard)
      return () => { guards.delete(guard) }
    }) as RegisterLeaveGuard,
    /**
     * 등록된 확인을 차례로 묻고, 모두 승인하면 last(있으면)를 묻는다. 모두 승인하면 onLeave를 부르고 true.
     * 아니면 처음 거절한 결정(false 또는 blocked)을 돌려준다.
     */
    async confirm(last?: () => Promise<LeaveDecision>): Promise<LeaveDecision> {
      const current = [...guards]
      for (const guard of current) {
        const decision = await guard.ask()
        if (decision !== true) return decision
      }
      if (last) {
        const decision = await last()
        if (decision !== true) return decision
      }
      for (const guard of current) guard.onLeave?.()
      return true
    },
    /** .booth 저장 직전: 각 화면의 반영 안 된 편집을 반영하고, 반영하지 못한 것의 안내 문구를 모은다. */
    async flush(): Promise<string[]> {
      const notes: string[] = []
      for (const guard of [...guards]) {
        const note = await guard.beforeSave?.()
        if (note) notes.push(note)
      }
      return notes
    }
  }
}
