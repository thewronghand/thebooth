import { errorReport, type ErrorLevel, type ErrorReport, type ErrorSource } from '@shared/errorReport'
import { sendFailuresTo } from '@shared/reportFailure'

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export function captureErrors(target: EventTarget, source: ErrorSource, record: (report: ErrorReport) => void): (error: unknown) => void {
  const report = (level: ErrorLevel, error: unknown, note: string | null = null) => record(errorReport(source, level, error, note))
  sendFailuresTo((label, error) => report('warning', error, label))
  target.addEventListener('error', (event) => {
    if (event instanceof ErrorEvent && event.error instanceof Error) report('error', event.error)
  })
  target.addEventListener('unhandledrejection', (event) => {
    if (event instanceof PromiseRejectionEvent && !isAbort(event.reason)) report('error', event.reason)
  })
  return (error) => {
    console.error(error)
    report('error', error, '화면을 그리지 못했습니다.')
  }
}
