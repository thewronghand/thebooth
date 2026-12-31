import { useState } from 'react'
import { showOwnedToast } from '@/components/ownedToast'
import { useInterval } from '@/hooks/useInterval'
import { useRuntime } from '@/lib/runtimeContext'
import { practicing, TURN_CHECK_MS } from './turn'

export function MovedToCpuNotice() {
  const runtime = useRuntime()
  const card = runtime.status === 'ready' && runtime.device === 'cpu' ? runtime.movedToCpu ?? null : null
  const [seen, setSeen] = useState<string | null>(null)
  const [waiting, setWaiting] = useState<string | null>(null)
  if (card !== seen) { setSeen(card); setWaiting(card) }
  useInterval(() => {
    if (waiting === null || practicing()) return
    setWaiting(null)
    showOwnedToast({
      tone: 'info', message: `${waiting} 그래픽카드는 GPU 처리를 지원하지 않아 CPU로 바꿨어요.`, backdrop: false,
      actions: [{ label: '확인', appearance: 'filled', variant: 'secondary', onClick: () => {} }]
    })
  }, waiting === null ? null : TURN_CHECK_MS)
  return null
}
