import { Button, Tooltip } from '@thewrong/ui'
import { Download, ExternalLink, FolderOpen, Plus, RotateCw, Settings, Trash2, Wrench, X } from 'lucide-react'
import { useId } from 'react'

interface Props {
  label: string
  ariaLabel?: string
  icon: 'trash' | 'close' | 'export' | 'plus' | 'reinstall' | 'link' | 'settings' | 'rebuild' | 'open'
  danger?: boolean
  compact?: boolean
  disabled?: boolean
  reason?: string | null
  stopRowPropagation?: boolean
  onClick: () => void
}

const ICONS = { trash: Trash2, close: X, export: Download, plus: Plus, reinstall: RotateCw, link: ExternalLink, settings: Settings, rebuild: Wrench, open: FolderOpen } as const

export function IconAction({ label, ariaLabel, icon, danger = false, compact = false, disabled, reason, stopRowPropagation = false, onClick }: Props) {
  const description = useId()
  const Icon = ICONS[icon]
  const hint = reason ?? label
  const explained = Boolean(disabled && reason)
  const name = ariaLabel ?? label
  return <><Tooltip content={hint}><span className="inline-flex" tabIndex={explained ? 0 : undefined} role={explained ? 'button' : undefined} aria-label={explained ? name : undefined} aria-disabled={explained ? true : undefined} aria-describedby={explained ? description : undefined} onClick={stopRowPropagation ? (event) => event.stopPropagation() : undefined} onKeyDown={stopRowPropagation ? (event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation() } : undefined}><Button type="button" size={compact ? 'mini' : 'small'} variant={danger ? 'danger' : 'secondary'} appearance={compact ? 'transparent' : 'outlined'} disabled={disabled} aria-label={explained ? undefined : name} aria-hidden={explained ? true : undefined} onClick={onClick}><Icon size={16} aria-hidden="true" /></Button></span></Tooltip>{explained && <span id={description} className="sr-only">{reason}</span>}</>
}
