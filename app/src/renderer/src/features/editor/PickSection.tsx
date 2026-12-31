import { useRef, type ReactNode } from 'react'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import type { AreaPick, PickedArea } from './useAreaPick'

export function PickSection({ area, pick, children }: { area: PickedArea; pick: AreaPick; children: ReactNode }) {
  const section = useRef<HTMLDivElement>(null)
  const { picked, target, reached } = pick
  const aimed = target?.area === area ? target : null
  useApplyEffect(() => {
    if (!aimed) return
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    section.current?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
    reached()
  }, [aimed, reached])
  return <div ref={section} data-picked={area === picked || undefined} className="min-w-0 scroll-mt-2 rounded-lg p-2 data-picked:ring-2 data-picked:ring-brand-500 data-picked:ring-inset">{children}</div>
}
