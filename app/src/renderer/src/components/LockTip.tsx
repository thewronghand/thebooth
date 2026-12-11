import { Tooltip } from '@thewrong/ui'
import { useId, type ReactNode } from 'react'

interface Props {
  reason: string | null
  fill?: boolean
  children: ReactNode
}

export function LockTip({ reason, fill = false, children }: Props) {
  const reasonId = useId()
  return <div className={fill ? 'grid' : 'flex'}>
    <Tooltip content={reason && <span>{reason}</span>}><div role={reason ? 'group' : undefined} tabIndex={reason ? 0 : undefined} aria-describedby={reason ? reasonId : undefined} className={fill ? 'w-full space-y-3' : undefined}>{children}</div></Tooltip>
    {reason && <span id={reasonId} hidden>{reason}</span>}
  </div>
}
