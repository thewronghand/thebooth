import { UnstyledButton } from '@thewrong/ui'
import { boxPlace } from './picturePlace'
import type { ShownScene } from './live/LiveVisualizer'
import { SLOT_NAMES, type PickedSlot } from './slotNames'

interface Props { scene: ShownScene; onPick: (slot: PickedSlot) => void }

export function SlotButtons({ scene: { data, views }, onPick }: Props) {
  const layout = data.layout?.name
  const { squares, wide } = SLOT_NAMES[layout ?? 'full']
  const shown = (slot: PickedSlot) => layout !== undefined || (slot === 'wide' ? views.wide : views.square) !== 'off'
  return [...squares, ['wide', wide] as const].map(([slot, place]) => {
    const box = data.boxes[slot]
    return box && shown(slot) && <UnstyledButton key={slot} aria-label={`${place} 비주얼라이저 고르기`} className="absolute cursor-pointer hover:shadow-[inset_0_0_0_4px_rgb(0_0_0/0.65)] hover:outline-2 hover:-outline-offset-2 hover:outline-white focus-visible:shadow-[inset_0_0_0_4px_rgb(0_0_0/0.65)] focus-visible:ring-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white focus-visible:outline-solid" style={boxPlace(box, layout)} onClick={() => onPick(slot)} />
  })
}
