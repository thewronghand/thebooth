import { app } from 'electron'
import { errorReport, type ErrorReport } from '@shared/errorReport'

const NORMAL_EXITS = ['clean-exit', 'killed']

export function isCrash(reason: string): boolean {
  return !NORMAL_EXITS.includes(reason)
}

export function watchProcess(record: (report: ErrorReport) => void, onBroken: () => void): void {
  process.on('uncaughtException', (error) => {
    console.error(error)
    record(errorReport('main', 'error', error))
    onBroken()
  })
  process.on('unhandledRejection', (reason) => {
    console.error(reason)
    record(errorReport('main', 'error', reason))
  })
  app.on('child-process-gone', (_event, details) => {
    if (isCrash(details.reason)) record({ source: 'main', level: 'warning', kind: 'ChildProcessGone', code: details.reason, note: details.type, frames: [] })
  })
}
