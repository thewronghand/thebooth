import type { Api } from '@/lib/api'
import { isTerminal } from '@/lib/jobEvents'
import { timeout } from '@/lib/scheduler'

const CHECK_MS = 200

export type JobApi = Pick<Api, 'getJob' | 'cancelJob'>

export async function stopJob(api: JobApi, started: Promise<string>): Promise<void> {
  try {
    const id = await started
    for (let job = await api.getJob(id); !isTerminal(job.status); job = await api.getJob(id)) {
      if (!job.cancel_requested) await api.cancelJob(id)
      await new Promise<void>((resolve) => { timeout(resolve, CHECK_MS) })
    }
  } catch (reason) { console.warn('[recording] 작업이 이미 끝났거나 처리 엔진이 없어 기다리지 않습니다.', reason) }
}
