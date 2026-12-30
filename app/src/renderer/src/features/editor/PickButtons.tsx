import { UnstyledButton } from '@thewrong/ui'
import type { CSSProperties } from 'react'
import type { AnyLayout, PreviewAreas } from '@/lib/api'
import type { ShownScene } from './live/LiveVisualizer'
import { boxPlace } from './picturePlace'
import { SLOT_NAMES, type PickedSlot } from './slotNames'
import type { PickedArea } from './useAreaPick'

const BUTTON_CLASS_NAME = 'absolute cursor-pointer hover:shadow-[inset_0_0_0_4px_rgb(0_0_0/0.65)] hover:outline-2 hover:-outline-offset-2 hover:outline-white focus-visible:shadow-[inset_0_0_0_4px_rgb(0_0_0/0.65)] focus-visible:ring-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white focus-visible:outline-solid'
const WHOLE_STAGE: CSSProperties = { inset: 0 }

interface Props { areas?: PreviewAreas; layout?: AnyLayout; scene: ShownScene | null; onPick: (area: PickedArea) => void }

function slotPlaces({ data, views }: ShownScene): { slot: PickedSlot; label: string; style: CSSProperties }[] {
  const layout = data.layout?.name
  const { squares, wide } = SLOT_NAMES[layout ?? 'full']
  const shown = (slot: PickedSlot) => layout !== undefined || (slot === 'wide' ? views.wide : views.square) !== 'off'
  return [...squares, ['wide', wide] as const].flatMap(([slot, place]) => {
    const box = data.boxes[slot]
    return box && shown(slot) ? [{ slot, label: `${place} 비주얼라이저 고르기`, style: boxPlace(box, layout) }] : []
  })
}

export function PickButtons({ areas, layout, scene, onPick }: Props) {
  const button = (key: string, area: PickedArea, label: string, style: CSSProperties) => <UnstyledButton key={key} aria-label={label} className={BUTTON_CLASS_NAME} style={style} onClick={() => onPick(area)} />
  const pictures = areas ? areas.pictures.map((box) => boxPlace(box, layout)) : layout === undefined ? [WHOLE_STAGE] : []
  return <>
    {pictures.map((style, index) => button(`background-${index}`, 'background', '배경 고르기', style))}
    {areas && button('lyrics', 'lyrics', '가사 고르기', boxPlace(areas.lyrics, layout))}
    {scene && slotPlaces(scene).map(({ slot, label, style }) => button(slot, slot, label, style))}
  </>
}
