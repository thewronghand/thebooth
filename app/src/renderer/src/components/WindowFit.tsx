import { useCallback, type ReactNode } from 'react'
import type { FittedLayout } from '@shared/ipc'
import { observeWindowFit } from '@/lib/windowFit'

export function WindowFit({ layout, children }: { layout: FittedLayout; children: ReactNode }) {
  const attach = useCallback((node: HTMLDivElement | null) => node ? observeWindowFit(layout, node) : undefined, [layout])
  return <div ref={attach}>{children}</div>
}
