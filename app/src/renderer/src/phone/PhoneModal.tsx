import { Modal } from '@thewrong/ui'
import type { ComponentProps } from 'react'

const ABOVE_SYSTEM_BAR = 'border-b-[calc(2rem+env(safe-area-inset-bottom))] border-brand-950 pb-0 sm:border-b-0'

export function PhoneModal(props: Omit<ComponentProps<typeof Modal>, 'className' | 'widthPx'>) {
  return <Modal {...props} widthPx={440} className={ABOVE_SYSTEM_BAR} />
}
