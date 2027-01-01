import { useState, useSyncExternalStore } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { PickedSlot } from '../slotNames'
import { SlotPool, type ShownSlots } from './slotPool'
import { spawnSlotWorker } from './spawnSlotWorker'

export type ReadySlots = Partial<Record<PickedSlot, string>>

export function useSlotPictures(shown: ShownSlots | null, redraw: () => void): { pool: SlotPool; ready: ReadySlots } {
  const [pool] = useState(() => new SlotPool(spawnSlotWorker))
  const latest = useLatestRef(redraw)
  useAbortableEffect((signal) => {
    pool.open(() => latest.current())
    signal.addEventListener('abort', () => pool.close())
  }, [pool, latest])
  useApplyEffect(() => { pool.show(shown) }, [pool, shown])
  const ready = useSyncExternalStore(pool.subscribe, pool.readyKeys)
  return { pool, ready: JSON.parse(ready) as ReadySlots }
}
