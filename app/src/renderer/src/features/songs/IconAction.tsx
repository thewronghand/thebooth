import { Button, Tooltip } from '@thewrong/ui'
import { Download, Trash2, X } from 'lucide-react'
import { useId } from 'react'

interface Props {
  label: string
  icon: 'trash' | 'close' | 'export'
  danger?: boolean
  compact?: boolean
  disabled?: boolean
  reason?: string | null
  stopRowPropagation?: boolean
  onClick: () => void
}

export function IconAction({ label, icon, danger = false, compact = false, disabled, reason, stopRowPropagation = false, onClick }: Props) {
  const description = useId()
  const Icon = icon === 'trash' ? Trash2 : icon === 'export' ? Download : X
  const hint = reason ?? label
  const explained = Boolean(disabled && reason)
  return <><Tooltip content={hint}><span className="inline-flex" tabIndex={explained ? 0 : undefined} role={explained ? 'button' : undefined} aria-label={explained ? label : undefined} aria-disabled={explained ? true : undefined} aria-describedby={explained ? description : undefined} onClick={stopRowPropagation ? (event) => event.stopPropagation() : undefined} onKeyDown={stopRowPropagation ? (event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation() } : undefined}><Button type="button" size={compact ? 'mini' : 'small'} variant={danger ? 'danger' : 'secondary'} appearance={compact ? 'transparent' : 'outlined'} disabled={disabled} aria-label={explained ? undefined : label} aria-hidden={explained ? true : undefined} onClick={onClick}><Icon size={16} aria-hidden="true" /></Button></span></Tooltip>{explained && <span id={description} className="sr-only">{reason}</span>}</>
}
