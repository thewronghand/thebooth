import { useState } from 'react'
import { NO_ERROR_SHARING, type ErrorSharing } from '@shared/errorReport'
import { reportFailure } from '@shared/reportFailure'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { bridge } from '@/lib/bridge'

export function useErrorSharing(): ErrorSharing {
  const [sharing, setSharing] = useState(NO_ERROR_SHARING)
  useAbortableEffect((signal) => {
    let receivedUpdate = false
    signal.addEventListener('abort', bridge().onErrorSharing((next) => {
      receivedUpdate = true
      if (!signal.aborted) setSharing(next)
    }))
    void bridge().getErrorSharing().then((next) => {
      if (!signal.aborted && !receivedUpdate) setSharing(next)
    }).catch((error: unknown) => reportFailure('[errors] 보내기 설정 확인 실패', error))
  }, [])
  return sharing
}
