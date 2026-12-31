import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

function createParked() {
  const host = typeof document === 'undefined' ? null : document.createElement('div')
  let parking: HTMLDivElement | null = null
  const park = (element: HTMLDivElement | null) => { parking = element }
  const place = (target: HTMLDivElement | null) => { if (host) (target ?? parking)?.appendChild(host) }
  return {
    keep: (content: ReactNode): ReactNode => <><div ref={park} hidden />{host && content && createPortal(content, host)}</>,
    show: (content: ReactNode, hidden = false): ReactNode => <div ref={place} hidden={hidden}>{host ? null : content}</div>
  }
}

export function useParked(): ReturnType<typeof createParked> {
  const [parked] = useState(createParked)
  return parked
}
