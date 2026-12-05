import type { CloseReason } from '@shared/ipc'

/** intercept 결과: 통과 / 렌더러에 확인 요청(close-request) / 메인이 네이티브 확인 창을 띄움. */
export type CloseDecision =
  | { action: 'allow' }
  | { action: 'ask-renderer'; reason: CloseReason }
  | { action: 'ask-native'; reason: CloseReason }
  /** 이전 곡을 옮기는 중이다. 메인이 "옮기는 중" 네이티브 확인 창을 띄운다(렌더러를 거치지 않는다). */
  | { action: 'ask-busy'; reason: CloseReason }

/**
 * 저장 안 된 변경이 있을 때 창 닫기·앱 종료를 가로채는 상태 기계.
 * - dirty가 아니거나 이미 진행을 허용했으면 통과시킨다.
 * - dirty고 기다리는 요청이 없으면 막고 렌더러에 확인을 맡긴다(ask-renderer).
 * - 렌더러 확인을 기다리는 중에 닫기·종료가 다시 들어오면 렌더러에 다시 보내지 않고 메인이 네이티브 확인 창을 띄운다(ask-native).
 *   렌더러가 멈췄어도 닫을 수 있게 하기 위함이다. 이유가 다르면 종료(quit)로 올린다(닫기 대기 중 종료 요청 → 종료).
 * - 렌더러는 사용자가 확인 창에서 취소하면 바로 cancel을 부른다. 저장 중 등으로 막혔거나 다른 확인이 진행 중이면
 *   막힘이 풀릴 때까지 pending을 남겨 두므로, 그동안 다시 닫으면 ask-native(강제 닫기 확인)가 된다. 렌더러 쪽 막힘이
 *   풀리지 않아도 끌 수 있게. 막힘이 풀리면 렌더러가 cancel을 불러 다음 닫기는 다시 ask-renderer가 된다.
 * - 네이티브 확인 창이 떠 있는 동안 렌더러의 cancel로 pending이 비워질 수 있다. 그 창에서 "닫기"를 고르면
 *   proceed(fallback)로 창을 띄운 이유대로 닫는다(사용자가 강제 닫기를 고른 것이므로).
 * - pending은 proceed(진행)·cancel(취소)·intercept에서만 바뀐다. setDirty(false)는 pending을 지우지 않는다
 *   (저장 완료로 dirty:false가 proceed보다 먼저 와도 "저장 후 닫기"가 동작해야 하므로).
 * - busy(이전 곡 옮기는 중)면 dirty보다 먼저 ask-busy로 막는다. 메인이 바로 확인 창을 띄우고, 닫기면 proceed, 취소면 cancel한다.
 *   창 표시(제목·•)와는 무관하다.
 * - reset은 렌더러가 다시 읽힐 때 부른다(렌더러 상태가 사라졌으므로 dirty·busy·pending 모두 비운다).
 */
export class CloseGuard {
  private dirty = false
  private busy = false
  private allowed = false
  private pending: CloseReason | null = null

  setDirty(dirty: boolean): void {
    this.dirty = dirty
  }

  setBusy(busy: boolean): void {
    this.busy = busy
  }

  reset(): void {
    this.dirty = false
    this.busy = false
    this.pending = null
  }

  intercept(reason: CloseReason): CloseDecision {
    if (this.allowed) return { action: 'allow' }
    if (this.busy) {
      // 확인 창이 떠 있는 중에 종료 요청이 오면 종료로 올린다.
      this.pending = this.pending === 'quit' || reason === 'quit' ? 'quit' : reason
      return { action: 'ask-busy', reason: this.pending }
    }
    if (!this.dirty) return { action: 'allow' }
    if (this.pending === null) {
      this.pending = reason
      return { action: 'ask-renderer', reason }
    }
    if (reason === 'quit') this.pending = 'quit'
    return { action: 'ask-native', reason: this.pending }
  }

  /**
   * 기다리던 닫기·종료가 있으면 허용 상태로 바꾸고 그 이유를 돌려준다. 없으면 fallback(네이티브 확인 창을 띄운 이유)으로
   * 진행하고, fallback도 없으면 아무것도 하지 않는다.
   */
  proceed(fallback: CloseReason | null = null): CloseReason | null {
    const reason = this.pending ?? fallback
    if (reason === null) return null
    this.pending = null
    this.allowed = true
    return reason
  }

  /** 렌더러가 '취소'를 골랐다. 기다리던 요청을 비운다. 다음 닫기 시도 때 다시 묻는다. */
  cancel(): void {
    this.pending = null
  }
}
