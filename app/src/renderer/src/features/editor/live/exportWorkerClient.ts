import type { ExportEnding, RunningExport } from './visualizerExports'

export interface ExportStart { baseUrl: string; token: string; id: string }

export interface ExportWorkerHandle {
  onmessage: ((event: MessageEvent) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  postMessage(message: ExportStart): void
  terminate(): void
}

export function startExportWorker(worker: ExportWorkerHandle, start: ExportStart): RunningExport {
  let end: (ending: ExportEnding) => void = () => {}
  const done = new Promise<ExportEnding>((resolve) => { end = resolve })
  const finish = (ending: ExportEnding) => { worker.terminate(); end(ending) }
  worker.onmessage = () => { finish('finished') }
  worker.onerror = () => { finish('crashed') }
  worker.postMessage(start)
  return { done, stop: () => { finish('stopped') } }
}
