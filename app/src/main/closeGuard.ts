import type { CloseReason } from '@shared/ipc'

/**
 * 저장 안 된 변경이 있을 때 창 닫기·앱 종료를 가로채는 상태 기계.
 * - dirty가 아니면 닫기·종료를 그대로 통과시킨다.
 * - dirty면 막고(intercept가 이유를 돌려줌) 렌더러의 확인을 기다린다. 마지막 요청의 이유가 남는다.
 * - 렌더러가 proceed를 부르면 그 뒤로는 모두 통과시키고, 기다리던 이유(닫기/종료)를 돌려준다.
 * 렌더러가 '취소'를 고르면 아무것도 부르지 않는다. 다음 닫기 시도 때 다시 묻는다.
 */
export class CloseGuard {
  private dirty = false
  private allowed = false
  private pending: CloseReason | null = null

  setDirty(dirty: boolean): void {
    this.dirty = dirty
    if (!dirty) this.pending = null
  }

  /** 막아야 하면 렌더러에 보낼 이유를, 통과시키면 null을 돌려준다. */
  intercept(reason: CloseReason): CloseReason | null {
    if (this.allowed || !this.dirty) return null
    this.pending = reason
    return reason
  }

  /** 기다리던 닫기·종료가 있으면 허용 상태로 바꾸고 그 이유를 돌려준다. 없으면 아무것도 하지 않는다. */
  proceed(): CloseReason | null {
    const reason = this.pending
    if (reason === null) return null
    this.pending = null
    this.allowed = true
    return reason
  }
}
