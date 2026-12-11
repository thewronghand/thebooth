import { Button, Tooltip, type ButtonBaseProps } from '@thewrong/ui'
import { useId } from 'react'

interface Props extends Omit<ButtonBaseProps, 'children'> {
  children: string
  reason?: string | null
}

export function ReasonButton({ children, reason, disabled, 'aria-label': ariaLabel, ...button }: Props) {
  const reasonId = useId()
  const explained = Boolean(disabled && reason)
  return <><Tooltip content={explained && <span>{reason}</span>}><span className="inline-flex" tabIndex={explained ? 0 : undefined} role={explained ? 'button' : undefined} aria-label={explained ? ariaLabel ?? children : undefined} aria-disabled={explained ? true : undefined} aria-describedby={explained ? reasonId : undefined}><Button {...button} disabled={disabled} aria-label={explained ? undefined : ariaLabel} aria-hidden={explained ? true : undefined}>{children}</Button></span></Tooltip>{explained && <span id={reasonId} hidden>{reason}</span>}</>
}
