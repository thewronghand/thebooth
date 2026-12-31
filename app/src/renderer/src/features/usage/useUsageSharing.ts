import { useState } from 'react'
import { NO_USAGE_SHARING, type UsageSharing } from '@shared/usageSharing'
import { reportFailure } from '@shared/reportFailure'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { bridge } from '@/lib/bridge'

export function useUsageSharing(): UsageSharing {
  const [sharing, setSharing] = useState(NO_USAGE_SHARING)
  useAbortableEffect((signal) => {
    let receivedUpdate = false
    signal.addEventListener('abort', bridge().onUsageSharing((next) => {
      receivedUpdate = true
      if (!signal.aborted) setSharing(next)
    }))
    void bridge().getUsageSharing().then((next) => {
      if (!signal.aborted && !receivedUpdate) setSharing(next)
    }).catch((error: unknown) => reportFailure('[usage] 통계 설정 확인 실패', error))
  }, [])
  return sharing
}
