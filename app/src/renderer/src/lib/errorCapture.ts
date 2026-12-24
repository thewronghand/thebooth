import { errorReport, type ErrorLevel } from '@shared/errorReport'
import { sendFailuresTo } from '@shared/reportFailure'
import { bridge } from './bridge'

function report(level: ErrorLevel, error: unknown, note: string | null = null): void {
  void bridge().reportError(errorReport('renderer', level, error, note)).catch((reason: unknown) => console.error('[errors] 오류를 기록하지 못했습니다.', reason))
}

export function reportCrash(error: unknown): void {
  console.error(error)
  report('error', error, '화면을 그리지 못했습니다.')
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export function captureErrors(target: EventTarget): void {
  sendFailuresTo((label, error) => report('warning', error, label))
  target.addEventListener('error', (event) => {
    if (event instanceof ErrorEvent && event.error instanceof Error) report('error', event.error)
  })
  target.addEventListener('unhandledrejection', (event) => {
    if (event instanceof PromiseRejectionEvent && !isAbort(event.reason)) report('error', event.reason)
  })
}
