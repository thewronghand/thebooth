import { Button } from '@thewrong/ui'
import { Trash2, X } from 'lucide-react'

interface Props {
  label: string
  icon: 'trash' | 'close'
  danger?: boolean
  compact?: boolean
  disabled?: boolean
  onClick: () => void
}

export function IconAction({ label, icon, danger = false, compact = false, disabled, onClick }: Props) {
  const Icon = icon === 'trash' ? Trash2 : X
  return <Button type="button" size={compact ? 'mini' : 'small'} variant={danger ? 'danger' : 'secondary'} appearance={compact ? 'transparent' : 'outlined'} disabled={disabled} aria-label={label} title={label} onClick={onClick}><Icon size={16} aria-hidden="true" /></Button>
}
