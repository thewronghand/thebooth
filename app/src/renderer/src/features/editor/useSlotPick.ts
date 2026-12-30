import { useCallback, useState } from 'react'
import type { AnyLayout } from '@/lib/api'
import { hasSlot, type PickedSlot } from './slotNames'

export function useSlotPick(layout: AnyLayout | undefined) {
  const [open, setOpen] = useState<PickedSlot | null>(null)
  const [target, setTarget] = useState<{ slot: PickedSlot } | null>(null)
  if (open !== null && !hasSlot(layout, open)) setOpen(null)
  const reached = useCallback(() => setTarget(null), [])
  return {
    open, target, reached,
    toggle: (slot: PickedSlot) => setOpen(slot === open ? null : slot),
    choose: (slot: PickedSlot) => { setOpen(slot); setTarget({ slot }) }
  }
}

export type SlotPick = ReturnType<typeof useSlotPick>
