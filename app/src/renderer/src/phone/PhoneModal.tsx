import { ResponsiveOverlay, type Modal } from '@thewrong/ui'
import type { ComponentProps } from 'react'

const ABOVE_SYSTEM_BAR = 'phone-sheet border-b-[calc(2rem+env(safe-area-inset-bottom))] border-brand-950 pb-0 sm:border-b-0'

export function PhoneModal({ widthPx = 440, ...props }: Omit<ComponentProps<typeof Modal>, 'className'>) {
  return <ResponsiveOverlay {...props} widthPx={widthPx} className={ABOVE_SYSTEM_BAR} />
}
