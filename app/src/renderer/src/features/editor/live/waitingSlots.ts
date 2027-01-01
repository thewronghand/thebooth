import type { AnyLayout, LayerBox, VisualizerBoxes } from '@/lib/api'
import { SLOT_NAMES, type PickedSlot } from '../slotNames'
import type { SlotSources, VisualizerSlots } from '../visualizer'
import type { SlotScene } from './slotMessages'

export interface ChosenViews extends VisualizerSlots { sources?: SlotSources }
export interface DrawnViews extends ChosenViews { boxes: VisualizerBoxes }
interface Painting { scenes: readonly SlotScene[]; ready: Partial<Record<PickedSlot, string>>; waiting: readonly PickedSlot[] }
interface Loading { layout?: AnyLayout; places: VisualizerBoxes; loading: boolean }

const overlaps = ([left, top, right, bottom]: Readonly<LayerBox>, [otherLeft, otherTop, otherRight, otherBottom]: Readonly<LayerBox>): boolean =>
  left < otherRight && otherLeft < right && top < otherBottom && otherTop < bottom

export function waitingSlots(wanted: ChosenViews, drawn: DrawnViews | null, { layout, places, loading }: Loading): PickedSlot[] {
  const slots: PickedSlot[] = [...SLOT_NAMES[layout ?? 'full'].squares.map(([slot]) => slot), 'wide']
  const source = ({ sources = {} }: ChosenViews, slot: PickedSlot) => slot === 'wide' ? undefined : sources[slot] ?? 'both'
  return slots.filter((slot) => {
    const view = wanted[slot] ?? 'off'
    if (view === 'off') return false
    if (drawn === null || drawn[slot] !== view || source(drawn, slot) !== source(wanted, slot)) return true
    return loading && String(drawn.boxes[slot]) !== String(places[slot])
  })
}

export function unpaintedSlots(wanted: ChosenViews, drawn: DrawnViews, { scenes, ready, waiting }: Painting): PickedSlot[] {
  return scenes.flatMap(({ slot, key }) => ready[slot] !== key && wanted[slot] === drawn[slot] && !waiting.includes(slot) ? [slot] : [])
}

export function hiddenBoxes(waiting: readonly PickedSlot[], drawn: VisualizerBoxes, places: VisualizerBoxes): LayerBox[] {
  const covered = waiting.map((slot) => places[slot]).filter((place) => place !== undefined)
  return (Object.entries(drawn) as [PickedSlot, LayerBox][]).flatMap(([slot, box]) =>
    waiting.includes(slot) || covered.some((place) => overlaps(box, place)) ? [box] : [])
}
