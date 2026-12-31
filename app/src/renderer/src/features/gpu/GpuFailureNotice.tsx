import { useState } from 'react'
import { showOwnedToast } from '@/components/ownedToast'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useInterval } from '@/hooks/useInterval'
import type { GpuFailure } from '@/lib/api'
import { subscribeGpuFailures } from '@/lib/gpuFailures'
import { useRuntime } from '@/lib/runtimeContext'
import { useSidecar } from '@/lib/sidecarContext'
import { watchStartedJobs } from '@/lib/startedJobWatch'
import { GpuFailureModal } from './GpuFailureModal'
import { GPU_FAILED } from './gpuFailureText'
import { practicing, TURN_CHECK_MS } from './turn'
import { useEngineRecovery } from './useEngineRecovery'

export function GpuFailureNotice() {
  const [waiting, setWaiting] = useState<GpuFailure | null>(null)
  const [opened, setOpened] = useState<GpuFailure | null>(null)
  const recover = useEngineRecovery()
  const sidecar = useSidecar()
  const runtime = useRuntime()
  const [engine, setEngine] = useState<string | null>(null)
  if (sidecar.status === 'ready' && sidecar.baseUrl !== engine) setEngine(sidecar.baseUrl)
  useAbortableEffect((signal) => {
    signal.addEventListener('abort', watchStartedJobs())
    signal.addEventListener('abort', subscribeGpuFailures(({ baseUrl, failure }) => {
      setWaiting(failure)
      if (failure.restart) recover(baseUrl)
    }))
  }, [recover])
  useInterval(() => {
    if (!waiting || practicing()) return
    setWaiting(null)
    if (runtime.status === 'ready' && runtime.device === 'cpu') return
    showOwnedToast({
      tone: 'danger', message: GPU_FAILED, backdrop: false,
      actions: [{ label: '자세히 보기', appearance: 'filled', variant: 'secondary', onClick: () => setOpened(waiting) }]
    })
  }, waiting && !opened ? TURN_CHECK_MS : null)
  return <GpuFailureModal key={engine} failure={opened} onClose={() => setOpened(null)} />
}
