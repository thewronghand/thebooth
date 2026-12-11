import { EditableText, Tooltip, type EditableTextProps } from '@thewrong/ui'
import type { FocusEvent } from 'react'

type Props = EditableTextProps & { editing: boolean }

function keepTooltipClosedWhenInputReturnsFocus(event: FocusEvent<HTMLElement>): void {
  const returnedFromRemovedInput = event.relatedTarget === null
  if (returnedFromRemovedInput) event.stopPropagation()
}

export function HeaderText(props: Props) {
  return <Tooltip content={props.editing ? null : '클릭하여 편집'}>
    <span className="inline-flex min-w-0" onFocus={keepTooltipClosedWhenInputReturnsFocus}><EditableText {...props} /></span>
  </Tooltip>
}
