import { Tooltip } from '@thewrong/ui'
import { useState, type PointerEvent } from 'react'

interface Props {
  text: string
  className?: string
  role?: 'status'
}

export function TruncatedText({ text, className = '', role }: Props) {
  const [clipped, setClipped] = useState(false)
  const measure = ({ currentTarget }: PointerEvent<HTMLElement>) => setClipped(currentTarget.scrollWidth > currentTarget.clientWidth)
  return <span role={role} className={`grid min-w-0 grid-cols-1 ${className}`}>
    <Tooltip content={clipped ? <span className="[overflow-wrap:anywhere]">{text}</span> : null}>
      <span className="min-w-0 flex-1 truncate" onPointerEnter={measure}>{text}</span>
    </Tooltip>
  </span>
}
