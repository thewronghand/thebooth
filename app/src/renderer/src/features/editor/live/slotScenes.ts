import type { SlotName, SoundSource, SquareView, VisualizerScene, VisualizerSound, VisualizerStyle } from '@/lib/api'
import type { PickedSlot } from '../slotNames'
import { SLOTS, drawsSound } from '../visualizer'
import type { SlotScene, Views } from './slotMessages'
import type { TrackerScreen } from './trackerTint'

interface Drawn { songId: string; semitones: number; style: VisualizerStyle; dots?: boolean; trackers?: TrackerScreen }

const [FIRST, ...REST] = SLOTS
const PAINT_ORDER: readonly PickedSlot[] = [FIRST, 'wide', ...REST]

function soundOf(sound: VisualizerSound | undefined, view: SquareView | undefined, source: SoundSource): VisualizerSound | undefined {
  if (!sound) return undefined
  const { beats, mr } = sound
  return {
    ...(beats && { beats }),
    ...(drawsSound(view) && { ...(source === 'both' && mr?.tones && { mr: { tones: mr.tones } }), [source]: sound[source] })
  }
}

function onlySlot(slot: SlotName, { square, split = {} }: Views): { view: SquareView; source: SoundSource; views: Views } {
  const source = split.sources?.[slot] ?? 'both'
  const sources = { [slot]: source }
  if (slot === 'square') return { view: square, source, views: { square, wide: 'off', split: { sources } } }
  return { view: split[slot] ?? 'off', source, views: { square: 'off', wide: 'off', split: { [slot]: split[slot], sources } } }
}

export function slotScenes(data: VisualizerScene, views: Views, { songId, semitones, style, dots, trackers }: Drawn): SlotScene[] {
  return PAINT_ORDER.flatMap((slot): SlotScene[] => {
    const box = data.boxes[slot]
    const shared = { slot, semitones, style, dots }
    const keyOf = (view: string, source?: SoundSource) => JSON.stringify([songId, view, source, box, data.layout?.name])
    if (!box) return []
    if (slot === 'wide') {
      if (views.wide === 'off') return []
      return [{ ...shared, key: keyOf(views.wide), views: { square: 'off', wide: views.wide }, data: { ...data, sound: soundOf(data.sound, undefined, 'both'), backdrops: undefined } }]
    }
    const { view, source, views: only } = onlySlot(slot, views)
    if (view === 'off') return []
    const backdrop = data.backdrops?.[slot]
    return [{
      ...shared, key: keyOf(view, source), views: only,
      data: { ...data, sound: soundOf(data.sound, view, source), backdrops: backdrop && { [slot]: backdrop } },
      tracker: trackers && { backed: trackers.backed.filter((backed) => backed === slot), colors: trackers.colors[slot] ? { [slot]: trackers.colors[slot] } : {} }
    }]
  })
}
