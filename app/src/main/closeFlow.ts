import { app, dialog } from 'electron'
import type { CloseReason, ProjectWindowState } from '@shared/ipc'
import type { AppWindow } from './appWindow'
import { CloseGuard } from './closeGuard'
import { closeGuardDirty } from './projectFile'

export class CloseFlow {
  quitStarted = false
  private readonly guard = new CloseGuard()
  private confirmOpen = false

  constructor(private readonly window: AppWindow, private readonly cancelInstall: () => void) {}

  follow(state: ProjectWindowState | null): void {
    this.guard.setDirty(closeGuardDirty(state))
  }

  setMigrating(running: boolean): void {
    this.guard.setBusy(running)
  }

  reset(): void {
    this.guard.reset()
    this.cancelInstall()
  }

  intercept(reason: CloseReason): boolean {
    const decision = this.guard.intercept(reason)
    if (decision.action === 'allow') return false
    if (decision.action === 'ask-renderer') this.window.sendProjectCommand({ type: 'close-request', reason: decision.reason })
    else if (decision.action === 'ask-busy') void this.confirmWhileMigrating()
    else void this.confirmNatively(decision.reason)
    return true
  }

  proceed(fallback: CloseReason | null = null): void {
    const reason = this.guard.proceed(fallback)
    if (reason === 'quit') app.quit()
    else if (reason === 'close') this.window.live()?.close()
  }

  cancel(): void {
    this.guard.cancel()
    this.cancelInstall()
  }

  private confirmNatively(reason: CloseReason): Promise<void> {
    return this.confirm('저장하지 않은 변경이 있습니다. 저장하지 않고 닫을까요?', (agreed) => { if (agreed) this.proceed(reason) })
  }

  private confirmWhileMigrating(): Promise<void> {
    return this.confirm('이전 곡을 옮기는 중이에요. 지금 닫으면 남은 곡은 옮겨지지 않아요.', (agreed) => { if (agreed) this.proceed(); else this.cancel() })
  }

  private async confirm(message: string, answered: (agreed: boolean) => void): Promise<void> {
    const main = this.window.live()
    if (this.confirmOpen || !main) return
    this.confirmOpen = true
    try {
      const { response } = await dialog.showMessageBox(main, {
        type: 'warning', message, buttons: ['닫기', '취소'], defaultId: 1, cancelId: 1
      })
      answered(response === 0)
    } finally {
      this.confirmOpen = false
    }
  }
}
