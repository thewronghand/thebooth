import type { RuntimeReconfigureRefusal, SidecarState } from '@shared/ipc'

export async function activeJobsRefusal(state: SidecarState | undefined, fetchJobs: typeof fetch = fetch): Promise<RuntimeReconfigureRefusal | null> {
  if (state?.status !== 'ready') return null
  let jobs: unknown
  try {
    const response = await fetchJobs(`${state.baseUrl}/jobs`, { headers: { Authorization: `Bearer ${state.token}` }, signal: AbortSignal.timeout(5_000) })
    if (!response.ok) return 'jobs-unknown'
    jobs = await response.json()
  } catch {
    return 'jobs-unknown'
  }
  if (!Array.isArray(jobs)) return 'jobs-unknown'
  const active = jobs.some((job: unknown) => {
    const status = typeof job === 'object' && job !== null ? (job as { status?: unknown }).status : undefined
    return status === 'queued' || status === 'running'
  })
  return active ? 'busy' : null
}
