import { Skeleton } from '@thewrong/ui'
import type { AnyLayout, VisualizerBoxes } from '@/lib/api'
import { boxPlace } from '../picturePlace'
import type { PickedSlot } from '../slotNames'

interface Props { slots: VisualizerBoxes; layout?: AnyLayout; waiting: readonly PickedSlot[] }

export function SlotSkeletons({ slots, layout, waiting }: Props) {
  const places = waiting.flatMap((slot) => {
    const box = slots[slot]
    return box ? [{ slot, style: boxPlace(box, layout) }] : []
  })
  if (places.length === 0) return null
  return <>
    {places.map(({ slot, style }) => <Skeleton key={slot} className="pointer-events-none absolute rounded-none bg-slate-500/30" style={style} />)}
    <span role="status" className="sr-only">비주얼라이저를 불러오는 중</span>
  </>
}
