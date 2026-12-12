import { describe, expect, it } from 'vitest'
import { startExportWorker, type ExportStart, type ExportWorkerHandle } from '@/features/editor/live/exportWorkerClient'

class FakeWorker implements ExportWorkerHandle {
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  terminated = false
  posted: ExportStart[] = []
  postMessage(message: ExportStart): void { this.posted.push(message) }
  terminate(): void { this.terminated = true }
}

describe('내보내기 그리기 Worker', () => {
  it('시작 정보를 넘기고, 끝나거나 죽거나 멈추면 끝난 이유로 정리한다', async () => {
    const start = { baseUrl: 'http://127.0.0.1:1', token: 't', id: 'a' }
    const workers = [new FakeWorker(), new FakeWorker(), new FakeWorker()]
    const [finished, crashed, stopped] = workers.map((worker, index) => startExportWorker(worker, { ...start, id: String(index) }))
    expect(workers[0].posted).toEqual([{ ...start, id: '0' }])
    workers[0].onmessage?.(new MessageEvent('message'))
    workers[1].onerror?.(new Event('error') as ErrorEvent)
    stopped.stop()
    expect(await Promise.all([finished.done, crashed.done, stopped.done])).toEqual(['finished', 'crashed', 'stopped'])
    expect(workers.map((worker) => worker.terminated)).toEqual([true, true, true])
  })
})
