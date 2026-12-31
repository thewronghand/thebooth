import { useCallback, useState } from 'react'
import type { AnyLayout } from '@/lib/api'
import { hasSlot, type PickedSlot } from './slotNames'

export type PickedArea = 'background' | 'lyrics' | PickedSlot

const hasArea = (layout: AnyLayout | undefined, area: PickedArea): boolean => area === 'background' || area === 'lyrics' || hasSlot(layout, area)

export function useAreaPick(layout: AnyLayout | undefined, shown: boolean) {
  const [picked, setPicked] = useState<PickedArea | null>(null)
  const [opened, setOpened] = useState<PickedSlot | null>(null)
  const [target, setTarget] = useState<{ area: PickedArea } | null>(null)
  const [seenLayout, setSeenLayout] = useState(layout)
  if (seenLayout !== layout) { setSeenLayout(layout); setOpened(null) }
  if (opened !== null && !shown) setOpened(null)
  if (picked !== null && !hasArea(layout, picked)) { setPicked(null); setTarget(null) }
  const reached = useCallback(() => setTarget(null), [])
  return {
    picked, opened, target, reached,
    choose: (area: PickedArea) => { setPicked(area); setOpened(null); setTarget({ area }) },
    open: (slot: PickedSlot) => { setPicked(slot); setOpened(slot) },
    close: () => setOpened(null)
  }
}

export type AreaPick = ReturnType<typeof useAreaPick>
