import type { Api } from '@/lib/api'
import { timeout } from '@/lib/scheduler'

export type ExportEnding = 'finished' | 'crashed' | 'stopped'

export interface RunningExport {
  done: Promise<ExportEnding>
  stop(): void
}

export const RETRY_MS = 1000
export const CRASHED = '그리기 작업이 멈췄습니다.'

type Watcher = Pick<Api, 'waitVisualizerRequests' | 'failVisualizerRequest'>

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) { resolve(); return }
    const wake = () => { signal.removeEventListener('abort', wake); resolve() }
    timeout(wake, ms, signal)
    signal.addEventListener('abort', wake, { once: true })
  })
}

export async function watchVisualizerExports(api: Watcher, spawn: (id: string) => RunningExport, signal: AbortSignal): Promise<void> {
  const running = new Map<string, RunningExport>()
  const started = new Set<string>()
  signal.addEventListener('abort', () => { for (const job of running.values()) job.stop(); running.clear() }, { once: true })
  let version = -1
  while (!signal.aborted) {
    let open: string[]
    try {
      const answer = await api.waitVisualizerRequests(version, signal)
      version = answer.version
      open = answer.requests.map((request) => request.id)
    } catch {
      await pause(RETRY_MS, signal)
      continue
    }
    if (signal.aborted) break
    for (const [id, job] of running) {
      if (!open.includes(id)) { job.stop(); running.delete(id) }
    }
    for (const id of open) {
      if (started.has(id)) continue
      started.add(id)
      const job = spawn(id)
      running.set(id, job)
      void job.done.then((ending) => {
        if (running.get(id) !== job) return
        running.delete(id)
        if (ending === 'crashed') return api.failVisualizerRequest(id, CRASHED).then(() => undefined)
      }).catch(() => undefined)
    }
  }
}
