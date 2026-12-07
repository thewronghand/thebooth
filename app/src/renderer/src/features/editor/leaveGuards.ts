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
 * settle: 진행 중인 입력란 커밋(onBlur로 시작한 제목·가수·화면 설정 저장)이 끝나고 그 응답이 화면 상태에 반영될 때까지
 * 기다린다. 반영하지 못한 것이 있으면 안내 문구(없으면 null). 떠나기 체인 시작과 저장 확인의 "저장" 직전에 부른다.
 *
 * beforeSave: .booth 저장(Cmd/Ctrl+S) 직전에 부른다. 아직 서버에 반영하지 않은 편집을 반영하고,
 * 반영하지 못한 것이 있으면 안내 문구를 돌려준다(없으면 null).
 *
 * unsaved: 서버에 반영하지 않은 편집(타이밍 draft·가사 편집)이 있는지. App이 프로젝트 dirty와 합쳐
 * 메인의 창 닫기·종료 가로채기에 보낸다. 값이 바뀌면 등록 결과의 changed()로 알린다.
 *
 * busy: 지금 물으면 blocked가 될 일(저장·요청 진행 중, 잘못 입력한 값 등)이 남아 있는지. 창 닫기가 막혀 메인 대기를
 * 남겨 둔 동안 App이 이 값으로 막힘이 풀렸는지 보고 대기를 비운다(App holdClose). 부수효과 없이 바로 답해야 한다.
 */
export type LeaveDecision = boolean | { blocked: string }
/** navigate: 편집기에서 다른 화면·프로젝트로 이동. close: 창 닫기·앱 종료(창이 하나라 앱이 끝나고 작업도 중단된다). */
export type LeaveReason = 'navigate' | 'close'
export interface LeaveGuard {
  /**
   * true면 승인, false면 사용자가 확인 창에서 취소, blocked면 막힘(이유를 안내하고 머묾. 빈 문자열이면 안내 없이 —
   * 다른 확인 창이 이미 떠 있는 등). 창 닫기에서 false면 메인 대기를 바로 비우고, blocked면 busy가 풀릴 때까지 남겨
   * 그동안의 닫기는 네이티브 강제 닫기 확인으로 간다.
   */
  ask: (reason: LeaveReason) => Promise<LeaveDecision>
  onLeave?: () => void
  settle?: () => Promise<string | null>
  beforeSave?: () => Promise<string | null>
  unsaved?: () => boolean
  busy?: () => boolean
}
/** 등록 해제 함수. changed()는 unsaved 값이 바뀌었음을 알린다. */
export interface LeaveGuardRegistration { (): void; changed: () => void }
export type RegisterLeaveGuard = (guard: LeaveGuard) => LeaveGuardRegistration

/** 포커스 중인 입력란을 blur해 onBlur 커밋(제목·가수·화면 설정·시각 입력)을 먼저 일으킨다. */
function blurActiveElement(): void {
  if (typeof document === 'undefined' || typeof HTMLElement === 'undefined') return
  const active = document.activeElement
  if (active instanceof HTMLElement) active.blur()
}

export function createLeaveGuards() {
  const guards = new Set<LeaveGuard>()
  const listeners = new Set<() => void>()
  const emit = () => { for (const listener of [...listeners]) listener() }
  /** 포커스 중인 입력란을 blur하고, 각 화면의 진행 중 쓰기가 끝날 때까지 기다린다. 반영하지 못한 것의 안내 문구를 모은다. */
  async function settle(): Promise<string[]> {
    blurActiveElement()
    const notes: string[] = []
    for (const guard of [...guards]) {
      const note = await guard.settle?.()
      if (note) notes.push(note)
    }
    return notes
  }
  return {
    register: ((guard) => {
      guards.add(guard)
      emit()
      const unregister = () => { if (guards.delete(guard)) emit() }
      return Object.assign(unregister, { changed: emit })
    }) as RegisterLeaveGuard,
    /**
     * 먼저 포커스 중인 입력란을 반영(settle)한 뒤, 등록된 확인을 차례로 묻고, 모두 승인하면 last(있으면)를 묻는다.
     * 모두 승인하면 onLeave를 부르고 true. 아니면 처음 거절한 결정(false 또는 blocked)을 돌려준다.
     * 입력란을 먼저 반영해야 그 편집으로 생긴 저장 안 된 변경을 last(프로젝트 저장 확인)가 보고 묻는다.
     * 입력란 반영이 실패하면(빈 제목·서버 오류 등) 떠나면 그 입력값이 사라지므로 blocked로 막는다.
     * 창 닫기 경로에서 blocked면 App이 메인 닫기 대기를 막힘(busy)이 풀릴 때까지 남긴다. 그동안 다시 닫으면 메인이
     * 렌더러를 거치지 않고 네이티브 확인으로 강제 닫기를 묻고, 풀리면 대기를 비워 다음 닫기는 다시 이 체인을 거친다.
     */
    async confirm(last?: (reason: LeaveReason) => Promise<LeaveDecision>, reason: LeaveReason = 'navigate'): Promise<LeaveDecision> {
      const unsettled = await settle()
      if (unsettled.length > 0) return { blocked: `${unsettled.join(' ')} 입력란을 확인한 뒤 다시 시도해 주세요.` }
      const current = [...guards]
      for (const guard of current) {
        const decision = await guard.ask(reason)
        if (decision !== true) return decision
      }
      if (last) {
        const decision = await last(reason)
        if (decision !== true) return decision
      }
      for (const guard of current) guard.onLeave?.()
      return true
    },
    settle,
    /**
     * .booth 저장 직전: 포커스 중인 입력란을 blur해 그 커밋을 일으킨 뒤, 각 화면이 반영 안 된 편집을 반영(커밋 끝까지 기다림)하게 하고
     * 반영하지 못한 것의 안내 문구를 모은다. 각 화면의 beforeSave가 settle과 같은 대기를 거친다.
     */
    async flush(): Promise<string[]> {
      blurActiveElement()
      const notes: string[] = []
      for (const guard of [...guards]) {
        const note = await guard.beforeSave?.()
        if (note) notes.push(note)
      }
      return notes
    },
    /** 등록된 화면 중 서버에 반영하지 않은 편집이 있는 곳이 있는지. */
    unsaved(): boolean {
      return [...guards].some((guard) => guard.unsaved?.() ?? false)
    },
    /** 등록된 화면 중 떠나기를 막는 일(busy)이 남은 곳이 있는지. */
    busy(): boolean {
      return [...guards].some((guard) => guard.busy?.() ?? false)
    },
    registered(): LeaveGuard[] {
      return [...guards]
    },
    /** 등록·해제·unsaved 변화를 구독한다. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
