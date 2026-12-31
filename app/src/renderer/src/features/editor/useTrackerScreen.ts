import { useMemo, type RefObject } from 'react'
import type { SlotName, TrackerColors } from '@/lib/api'
import type { TrackerScreen } from './live/trackerTint'
import type { SlotFiles } from './slotMedia'
import type { SlotPlayers } from './SlotMediaView'
import { SLOTS } from './visualizer'

export function useTrackerScreen(backdrops: SlotFiles, colors: TrackerColors | undefined, players: RefObject<SlotPlayers>): TrackerScreen {
  const chosen = JSON.stringify([SLOTS.filter((slot) => backdrops[slot]), colors ?? {}])
  return useMemo(() => {
    const [backed, named] = JSON.parse(chosen) as [SlotName[], TrackerColors]
    return { backed, colors: named, time: (slot) => players.current.get(slot)?.currentTime ?? 0 }
  }, [chosen, players])
}
