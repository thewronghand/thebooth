import { app, clipboard, dialog, shell, type BrowserWindow } from 'electron'
import { feedbackUrl } from '@shared/feedbackForm'
import { reportFailure } from '@shared/reportFailure'
import type { ErrorReporter } from './errorReporter'
import { systemName, systemVersion } from './systemInfo'

interface ErrorDialogsOptions {
  errors: ErrorReporter
  variant: () => string | null
  quitting: () => boolean
}

export class ErrorDialogs {
  private mainErrorShown = false

  constructor(private readonly options: ErrorDialogsOptions) {}

  async copyErrorInfo(): Promise<void> {
    clipboard.writeText(await this.options.errors.copyText())
  }

  async openFeedback(withErrors: boolean): Promise<void> {
    const os = [`${systemName(process.platform)} ${systemVersion()}`, process.arch, this.options.variant()].filter(Boolean).join(' · ')
    try {
      await shell.openExternal(feedbackUrl({ version: app.getVersion(), os, errors: withErrors ? await this.options.errors.newestFirst() : [] }))
    } catch (error) {
      reportFailure('[feedback] 의견 보내기 폼을 열지 못했습니다.', error)
      await dialog.showMessageBox({ type: 'error', message: '브라우저를 열지 못했습니다.', detail: '기본 브라우저를 확인한 뒤 다시 시도해 주세요.', buttons: ['확인'] })
    }
  }

  async showMainError(): Promise<void> {
    if (this.mainErrorShown || this.options.quitting()) return
    this.mainErrorShown = true
    if (!app.isReady()) {
      dialog.showErrorBox('thebooth를 시작하지 못했습니다.', '앱을 다시 켜 주세요.')
      await this.options.errors.flush()
      app.exit(1)
      return
    }
    const { response } = await dialog.showMessageBox({
      type: 'error', message: '예상하지 못한 문제가 생겼습니다.', detail: '앱이 이상하게 움직이면 저장한 뒤 다시 켜 주세요.', buttons: ['확인', '오류 정보 복사'], defaultId: 0, cancelId: 0
    })
    if (response === 1) await this.copyErrorInfo()
  }

  async offerReload(win: BrowserWindow): Promise<void> {
    for (;;) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'error', message: '화면이 멈췄습니다. 다시 열까요?', detail: '저장하지 않은 변경은 사라질 수 있습니다.', buttons: ['다시 열기', '오류 정보 복사', '종료'], defaultId: 0, cancelId: 0
      })
      if (win.isDestroyed()) return
      if (response === 0) { win.webContents.reload(); return }
      if (response === 2) { app.quit(); return }
      await this.copyErrorInfo()
    }
  }
}
