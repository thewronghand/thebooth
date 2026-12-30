import { Skeleton } from '@thewrong/ui'
import type { AnyLayout, VisualizerScene } from '@/lib/api'
import { boxPlace } from '../picturePlace'
import { SLOT_NAMES, type PickedSlot } from '../slotNames'
import type { VisualizerSlots } from '../visualizer'

interface Props { slots: VisualizerScene['boxes']; layout?: AnyLayout; wanted: VisualizerSlots; drawn: VisualizerSlots | null }

const isOn = (views: VisualizerSlots | null, slot: PickedSlot): boolean => (views?.[slot] ?? 'off') !== 'off'

export function SlotSkeletons({ slots, layout, wanted, drawn }: Props) {
  const names: PickedSlot[] = [...SLOT_NAMES[layout ?? 'full'].squares.map(([slot]) => slot), 'wide']
  const waiting = names.flatMap((slot) => {
    const box = slots[slot]
    return box && isOn(wanted, slot) && !isOn(drawn, slot) ? [{ slot, style: boxPlace(box, layout) }] : []
  })
  if (waiting.length === 0) return null
  return <>
    {waiting.map(({ slot, style }) => <Skeleton key={slot} className="pointer-events-none absolute rounded-none bg-slate-500/30" style={style} />)}
    <span role="status" className="sr-only">비주얼라이저를 불러오는 중</span>
  </>
}
