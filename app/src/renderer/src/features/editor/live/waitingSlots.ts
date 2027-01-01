import type { AnyLayout } from '@/lib/api'
import { SLOT_NAMES, type PickedSlot } from '../slotNames'
import type { SlotSources, VisualizerSlots } from '../visualizer'

export interface ChosenViews extends VisualizerSlots { sources?: SlotSources }

export function waitingSlots(wanted: ChosenViews, drawn: ChosenViews | null, layout?: AnyLayout): PickedSlot[] {
  const slots: PickedSlot[] = [...SLOT_NAMES[layout ?? 'full'].squares.map(([slot]) => slot), 'wide']
  const source = ({ sources = {} }: ChosenViews, slot: PickedSlot) => slot === 'wide' ? undefined : sources[slot] ?? 'both'
  return slots.filter((slot) => {
    const view = wanted[slot] ?? 'off'
    return view !== 'off' && (drawn === null || drawn[slot] !== view || source(drawn, slot) !== source(wanted, slot))
  })
}
