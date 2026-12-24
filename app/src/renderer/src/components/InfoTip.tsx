import { Tooltip } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import type { ReactNode } from 'react'

interface Props {
  label: string
  description: ReactNode
}

export function InfoTip({ label, description }: Props) {
  return <Tooltip content={<div>{description}</div>}><span role="img" tabIndex={0} aria-label={label} className="inline-flex rounded-full text-slate-500 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]"><Icon name="info" size={16} aria-hidden="true" /></span></Tooltip>
}
