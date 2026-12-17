import { buffersIn, type Job, type RunJob } from './jobs'

const MOST_WORKERS = 4

interface Waiting { job: Job; resolve: (output: unknown) => void; reject: (reason: unknown) => void }

export class JobPool {
  private readonly idle: Worker[]
  private readonly workers: Worker[]
  private readonly queue: Waiting[] = []
  private readonly running = new Set<Waiting>()
  private closed: { reason: unknown } | null = null

  constructor(open: () => Worker, count = Math.min(MOST_WORKERS, navigator.hardwareConcurrency || 1)) {
    this.workers = Array.from({ length: count }, open)
    this.idle = [...this.workers]
  }
  run: RunJob = (kind, input) => new Promise((resolve, reject) => {
    if (this.closed) { reject(this.closed.reason); return }
    this.queue.push({ job: { kind, input } as Job, resolve: resolve as (output: unknown) => void, reject })
    this.next()
  })
  close(reason: unknown): void {
    if (this.closed) return
    this.closed = { reason }
    for (const worker of this.workers) worker.terminate()
    for (const { reject } of [...this.running, ...this.queue.splice(0)]) reject(reason)
    this.running.clear()
    this.idle.length = 0
  }
  private next(): void {
    const worker = this.idle.pop()
    if (!worker) return
    const waiting = this.queue.shift()
    if (!waiting) { this.idle.push(worker); return }
    this.running.add(waiting)
    worker.onmessage = ({ data }: MessageEvent<unknown>) => {
      this.running.delete(waiting)
      this.idle.push(worker)
      waiting.resolve(data)
      this.next()
    }
    worker.onerror = (event) => { event.preventDefault(); this.close(new Error(event.message || '계산을 마치지 못했습니다.')) }
    worker.postMessage(waiting.job, buffersIn(waiting.job.input))
  }
}
