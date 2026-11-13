import { useCallback, useState } from 'react'
import type { SidecarState } from '@shared/ipc'
import { PrepareScreen } from './PrepareScreen'

interface Props {
  active: boolean
  sidecar: SidecarState
}

export function PrepareSession({ active, sidecar }: Props) {
  const [jobs, setJobs] = useState<Record<string, string>>({})
  const onJob = useCallback((modelId: string, jobId: string) => {
    setJobs((previous) => ({ ...previous, [modelId]: jobId }))
  }, [])

  if (!active) return null
  if (sidecar.status !== 'ready') {
    return <section className="mt-8"><p className="text-sm text-slate-500">처리 엔진이 준비되면 모델을 확인할 수 있습니다.</p></section>
  }
  return <PrepareScreen baseUrl={sidecar.baseUrl} token={sidecar.token} jobs={jobs} onJob={onJob} />
}
