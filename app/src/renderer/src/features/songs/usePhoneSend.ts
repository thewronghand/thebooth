import { useState } from 'react'
import type { PhoneSendState } from '@shared/phoneSend'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { bridge } from '@/lib/bridge'
import { reportFailure } from '@shared/reportFailure'

const PREPARING: PhoneSendState = { status: 'preparing' }

export function usePhoneSend(path: string | null): { state: PhoneSendState; restart: () => void } {
  const [attempt, setAttempt] = useState(0)
  const [seen, setSeen] = useState<{ path: string; attempt: number; state: PhoneSendState } | null>(null)
  useAbortableEffect((signal) => {
    if (path === null) return
    const show = (state: PhoneSendState) => { if (!signal.aborted) setSeen({ path, attempt, state }) }
    const unsubscribe = bridge().onPhoneSend(show)
    signal.addEventListener('abort', () => {
      unsubscribe()
      void bridge().stopPhoneSend().catch((error: unknown) => reportFailure('[phone] 보내기 닫기 실패', error))
    })
    void bridge().startPhoneSend(path).catch(() => show({ status: 'failed', problem: 'file' }))
  }, [path, attempt])
  const current = seen && (path === null || (seen.path === path && seen.attempt === attempt))
  return { state: current ? seen.state : PREPARING, restart: () => setAttempt((value) => value + 1) }
}
