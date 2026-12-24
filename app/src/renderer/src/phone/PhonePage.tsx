import type { ReactNode } from 'react'
import { IconAction } from '@/features/songs/IconAction'
import { useBackButton } from './useBackButton'

interface Props { label: string; title?: string; onBack: () => void; children: ReactNode }

export function PhonePage({ label, title = label, onBack, children }: Props) {
  useBackButton(true, onBack)
  return <section role="dialog" aria-modal="true" aria-label={label} className="fixed inset-0 z-40 flex flex-col bg-brand-950 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
    <header className="flex shrink-0 items-center gap-2 px-2 py-2">
      <IconAction label="뒤로" icon="back" inverse touch onClick={onBack} />
      <h2 className="min-w-0 flex-1 truncate text-lg font-bold">{title}</h2>
    </header>
    {children}
  </section>
}
