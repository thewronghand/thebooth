import type { SidecarState } from '@shared/ipc'

export const RECONFIGURE_BUSY = '진행 중인 작업이 있어 실행 환경을 다시 구성할 수 없습니다.'
export const RECONFIGURE_JOBS_UNKNOWN = '진행 중인 작업을 확인하지 못해 실행 환경을 다시 구성하지 않았습니다.'

/**
 * 재구성 직전에 처리 엔진의 /jobs로 대기·진행 중인 작업이 있는지 다시 확인한다(렌더러 확인과 요청 사이의 틈을 막는다).
 * 처리 엔진이 떠 있지 않으면 확인할 작업이 없다. 확인 자체가 실패하면 안전하게 거부한다.
 */
export async function assertNoActiveJobs(state: SidecarState | undefined, fetchJobs: typeof fetch = fetch): Promise<void> {
  if (state?.status !== 'ready') return
  let jobs: unknown
  try {
    const response = await fetchJobs(`${state.baseUrl}/jobs`, { headers: { Authorization: `Bearer ${state.token}` }, signal: AbortSignal.timeout(5_000) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    jobs = await response.json()
  } catch {
    throw new Error(RECONFIGURE_JOBS_UNKNOWN)
  }
  if (!Array.isArray(jobs)) throw new Error(RECONFIGURE_JOBS_UNKNOWN)
  const active = jobs.some((job: unknown) => {
    const status = typeof job === 'object' && job !== null ? (job as { status?: unknown }).status : undefined
    return status === 'queued' || status === 'running'
  })
  if (active) throw new Error(RECONFIGURE_BUSY)
}
