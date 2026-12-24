import { useState } from 'react'
import type { PhoneAppState } from '@shared/phoneApp'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { bridge } from '@/lib/bridge'
import { reportFailure } from '@shared/reportFailure'

const CHECKING: PhoneAppState = { status: 'fetching', progress: null }

export function usePhoneApp(open: boolean): { state: PhoneAppState; restart: () => void } {
  const [attempt, setAttempt] = useState(0)
  const [seen, setSeen] = useState<{ attempt: number; state: PhoneAppState } | null>(null)
  useAbortableEffect((signal) => {
    if (!open) return
    const show = (state: PhoneAppState) => { if (!signal.aborted) setSeen({ attempt, state }) }
    const unsubscribe = bridge().onPhoneApp(show)
    signal.addEventListener('abort', () => {
      unsubscribe()
      setSeen(null)
      void bridge().stopPhoneApp().catch((error: unknown) => reportFailure('[phone-app] 폰 앱 내주기 닫기 실패', error))
    })
    void bridge().startPhoneApp().catch(() => show({ status: 'failed', problem: 'offline' }))
  }, [open, attempt])
  return { state: open && seen?.attempt === attempt ? seen.state : CHECKING, restart: () => setAttempt((value) => value + 1) }
}
