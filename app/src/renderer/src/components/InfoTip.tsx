import { Tooltip } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useId, type ReactNode } from 'react'

interface Props {
  label: string
  description: string
  content?: ReactNode
}

export function InfoTip({ label, description, content = <span>{description}</span> }: Props) {
  const descriptionId = useId()
  return <>
    <Tooltip content={content}><span role="img" tabIndex={0} aria-label={label} aria-describedby={descriptionId} className="inline-flex rounded-full text-slate-500 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]"><Icon name="info" size={16} aria-hidden="true" /></span></Tooltip>
    {/* 외부 제약: @thewrong/ui Tooltip의 aria-describedby는 바깥 wrapper에 붙어 포커스 요소에서 읽히지 않는다. */}
    <span id={descriptionId} hidden>{description}</span>
  </>
}
