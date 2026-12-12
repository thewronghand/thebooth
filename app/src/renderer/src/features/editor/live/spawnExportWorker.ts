import ExportWorker from './exportWorker?worker'
import type { ExportStart } from './exportWorker'
import type { RunningExport } from './visualizerExports'

export function spawnExportWorker(start: ExportStart): RunningExport {
  const worker = new ExportWorker()
  const done = new Promise<'finished' | 'crashed'>((resolve) => {
    worker.onmessage = () => { worker.terminate(); resolve('finished') }
    worker.onerror = () => { worker.terminate(); resolve('crashed') }
  })
  worker.postMessage(start)
  return { done, stop: () => { worker.terminate() } }
}
