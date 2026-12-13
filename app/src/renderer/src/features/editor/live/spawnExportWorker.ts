import ExportWorker from './exportWorker?worker'
import { startExportWorker, type ExportStart } from './exportWorkerClient'
import type { RunningExport } from './visualizerExports'

export function spawnExportWorker(start: ExportStart): RunningExport {
  return startExportWorker(new ExportWorker(), start)
}
