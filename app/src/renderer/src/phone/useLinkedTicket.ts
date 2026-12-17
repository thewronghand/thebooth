import { useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { songs, stopWith, type LinkedTicket } from './native'

export function useLinkedTicket(receiving: string | null): { linked: LinkedTicket | null; clear: () => void } {
  const [linked, setLinked] = useState<LinkedTicket | null>(null)
  const latest = useLatestRef(receiving)
  useAbortableEffect((signal) => {
    stopWith(signal, songs.addListener('linked', (next) => {
      if (signal.aborted || ('ticket' in next && next.ticket === latest.current)) return
      setLinked((shown) => shown && 'ticket' in shown ? shown : next)
    }))
  }, [latest])
  return { linked, clear: () => setLinked(null) }
}
