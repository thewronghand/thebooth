import type { RuntimeReconfigureRefusal, SidecarState } from '@shared/ipc'

/**
 * 재구성 직전에 처리 엔진의 /jobs로 대기·진행 중인 작업이 있는지 다시 확인한다.
 * 렌더러의 확인과 메인의 요청 사이 틈을 좁힌다(없애지는 못한다 — 이 확인과 처리 엔진 멈춤 사이에 작업이 들어올 수 있다).
 * 제약: /jobs는 최근 작업 50개만 돌려준다(JobQueue.recent). 그보다 오래된 작업이 아직 대기·실행 중이면 놓칠 수 있다.
 * 처리 엔진이 떠 있지 않으면 확인할 작업이 없다(null). 확인 자체가 실패하면 안전하게 'jobs-unknown'으로 거부한다.
 */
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
