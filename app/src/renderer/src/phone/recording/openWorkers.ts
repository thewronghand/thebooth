import type { Encode } from './songExport'
import { JobPool } from './scoring/jobPool'
import type { RunJob } from './scoring/jobs'

const STOPPED = new DOMException('', 'AbortError')

export async function withJobs<Result>(signal: AbortSignal, work: (run: RunJob) => Promise<Result>): Promise<Result> {
  const pool = new JobPool(() => new Worker(new URL('./scoring/scoreWorker.ts', import.meta.url), { type: 'module' }))
  const stop = () => pool.close(STOPPED)
  signal.addEventListener('abort', stop)
  try { return await work(pool.run) } finally { signal.removeEventListener('abort', stop); stop() }
}

export async function withEncoder<Result>(signal: AbortSignal, work: (encode: Encode) => Promise<Result>): Promise<Result> {
  const worker = new Worker(new URL('./mp3Worker.ts', import.meta.url), { type: 'module' })
  const stop = new AbortController()
  const ended = AbortSignal.any([signal, stop.signal])
  const encode: Encode = (sound) => new Promise((resolve, reject) => {
    ended.throwIfAborted()
    worker.onmessage = ({ data }: MessageEvent<Uint8Array<ArrayBuffer>>) => resolve(data)
    worker.onerror = (event) => { event.preventDefault(); reject(new Error(event.message)) }
    ended.addEventListener('abort', () => reject(STOPPED), { once: true })
    worker.postMessage(sound, sound ? sound.map((channel) => channel.buffer as ArrayBuffer) : [])
  })
  try { return await work(encode) } finally { stop.abort(); worker.terminate() }
}
