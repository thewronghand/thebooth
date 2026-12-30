import type { AnyLayout, ExportDefaults, PortraitDefaults, VideoBackground } from '@/lib/api'
import type { PickedSlot } from './slotNames'
import { filledSlots, type SlotFiles } from './slotMedia'
import { slotsOf, type VisualizerSlots } from './visualizer'

export type OutlineArea = NonNullable<PortraitDefaults['outlines_off']>[number]
type LandscapeArea = NonNullable<ExportDefaults['outlines_off']>[number]
export type OutlinesOff = readonly OutlineArea[]

export const OUTLINE_AREAS = ['background', 'lyrics', 'wide', 'square', 'second', 'third', 'fourth', 'fifth', 'sixth'] as const satisfies readonly OutlineArea[]

const NO_OUTLINE = '「전체 배경」의 배경에는 외곽선이 없습니다.'
const NO_PICTURE = '배경이 단색이면 그림 칸이 없습니다.'
const NO_LYRICS = '화면에 나올 가사가 없습니다.'
const NEEDS_BOX = '자막 박스를 켜면 바꿀 수 있습니다.'
const NEEDS_VIEW = '이 칸의 비주얼라이저를 켜면 바꿀 수 있습니다.'

export function withOutline(off: OutlinesOff, area: OutlineArea, shown: boolean): OutlinesOff {
  return OUTLINE_AREAS.filter((known) => known === area ? !shown : off.includes(known))
}

export function savedOutlines(layout: AnyLayout | undefined, off: OutlinesOff = []): OutlineArea[] {
  const slots: readonly OutlineArea[] = slotsOf(layout)
  return OUTLINE_AREAS.filter((area) => off.includes(area) && (area === 'lyrics' || area === 'wide' || area === 'square' || (area === 'background' ? layout !== undefined : slots.includes(area))))
}

export const uprightOutlines = (off: OutlinesOff): OutlineArea[] => OUTLINE_AREAS.filter((area) => off.includes(area))

export function landscapeOutlines(layout: AnyLayout | undefined, off?: OutlinesOff): LandscapeArea[] {
  return savedOutlines(layout, off).filter((area) => area !== 'sixth')
}

interface OutlineScreen { layout: AnyLayout | undefined; background: VideoBackground; lyrics: boolean; box: boolean; views: VisualizerSlots; files?: SlotFiles }

const hasPicture = ({ layout, background }: Pick<OutlineScreen, 'layout' | 'background'>): boolean => layout !== undefined && background !== 'solid'

const isOn = (views: VisualizerSlots, slot: PickedSlot): boolean => (views[slot] ?? 'off') !== 'off'

function hasStripCell(slot: PickedSlot, views: VisualizerSlots): boolean {
  return (slot !== 'third' && slot !== 'fourth') || isOn(views, 'third') || isOn(views, 'fourth')
}

function slotLock(slot: PickedSlot, { layout, views, files }: OutlineScreen): string | null {
  return files?.[slot] || isOn(views, slot) || (layout === 'strip' && hasStripCell(slot, views)) ? null : NEEDS_VIEW
}

export function outlineLock(area: OutlineArea, screen: OutlineScreen): string | null {
  if (area === 'background') return hasPicture(screen) ? null : screen.layout ? NO_PICTURE : NO_OUTLINE
  if (area === 'lyrics') return screen.layout ? null : !screen.lyrics ? NO_LYRICS : screen.box ? null : NEEDS_BOX
  return slotLock(area, screen)
}

export function subtitlesDrawOutlines({ layout, background, lyrics, box, views, files = {}, off = [] }: OutlineScreen & { off?: OutlinesOff }): boolean {
  const shown = (area: OutlineArea): boolean => !off.includes(area)
  if (!layout) return lyrics && box && shown('lyrics')
  if (shown('lyrics') || (hasPicture({ layout, background }) && shown('background'))) return true
  if (filledSlots(files).some((slot) => slot !== 'closeup' && (slot === 'wide' || slot === 'square' || slotsOf(layout).includes(slot)) && shown(slot))) return true
  return layout === 'strip' && (['wide', 'square', ...slotsOf(layout)] as const).some((slot) => hasStripCell(slot, views) && shown(slot))
}
