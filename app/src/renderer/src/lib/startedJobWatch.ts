import { ApiError, createApi } from './api'
import { announceGpuFailure } from './gpuFailures'
import { isTerminal } from './jobEvents'
import { connectionEnded } from './jobStream'
import { interval } from './scheduler'
import { subscribeStartedJobs, type EngineConnection } from './startedJobs'

export const JOB_CHECK_MS = 1_000

async function settled(jobId: string, { baseUrl, token }: EngineConnection): Promise<boolean> {
  if (connectionEnded(baseUrl, token)) return true
  try {
    const { status, detail } = await createApi({ baseUrl, token }).getJob(jobId)
    if (status === 'failed' && detail?.kind === 'gpu') announceGpuFailure({ baseUrl, jobId, failure: detail })
    return isTerminal(status)
  } catch (reason) {
    return reason instanceof ApiError && reason.status === 404
  }
}

export function watchStartedJobs(): () => void {
  const pending = new Map<string, EngineConnection>()
  let checking = false
  async function check(): Promise<void> {
    if (checking) return
    checking = true
    for (const [jobId, connection] of [...pending]) if (await settled(jobId, connection)) pending.delete(jobId)
    checking = false
  }
  const stopListening = subscribeStartedJobs((connection, jobId) => { pending.set(jobId, connection) })
  const stopChecking = interval(() => { void check() }, JOB_CHECK_MS)
  return () => { stopListening(); stopChecking(); pending.clear() }
}
