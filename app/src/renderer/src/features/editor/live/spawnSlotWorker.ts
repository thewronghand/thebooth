import SlotWorker from './slotWorker?worker'
import type { SlotWorkerHandle } from './slotMessages'

export const spawnSlotWorker = (): SlotWorkerHandle => new SlotWorker()
