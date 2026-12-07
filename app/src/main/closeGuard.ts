import type { CloseReason } from '@shared/ipc'

export type CloseDecision =
  | { action: 'allow' }
  | { action: 'ask-renderer'; reason: CloseReason }
  | { action: 'ask-native'; reason: CloseReason }
  | { action: 'ask-busy'; reason: CloseReason }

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

  proceed(fallback: CloseReason | null = null): CloseReason | null {
    const reason = this.pending ?? fallback
    if (reason === null) return null
    this.pending = null
    this.allowed = true
    return reason
  }

  cancel(): void {
    this.pending = null
  }
}
