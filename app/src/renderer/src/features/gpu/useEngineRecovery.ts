import { useRef, useState } from 'react'
import { reportFailure } from '@shared/reportFailure'
import { useInterval } from '@/hooks/useInterval'
import { bridge } from '@/lib/bridge'
import { engineWriting } from '@/lib/engineWrites'
import { useSidecar } from '@/lib/sidecarContext'
import { practicing, TURN_CHECK_MS } from './turn'

export function useEngineRecovery(): (baseUrl: string) => void {
  const sidecar = useSidecar()
  const running = sidecar.status === 'ready' ? sidecar.baseUrl : null
  const [broken, setBroken] = useState<string | null>(null)
  const asking = useRef(false)
  if (broken !== null && broken !== running) setBroken(null)

  async function recover(baseUrl: string): Promise<void> {
    if (asking.current || practicing() || engineWriting()) return
    asking.current = true
    try {
      if ((await bridge().recoverSidecar(baseUrl)).ok) setBroken(null)
    } catch (reason) {
      reportFailure('[gpu] 처리 엔진 다시 시작 실패', reason)
      setBroken(null)
    } finally { asking.current = false }
  }
  useInterval(() => { if (broken !== null) void recover(broken) }, broken === null ? null : TURN_CHECK_MS)
  return setBroken
}
