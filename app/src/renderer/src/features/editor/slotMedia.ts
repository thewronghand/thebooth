import type { AnyLayout, MediaScreen, MediaSlot, Song, SquareView, WideView } from '@/lib/api'
import type { MonitorSettings } from './monitorSettings'
import type { PickedSlot } from './slotNames'
import { isUpright } from './uprightLayout'

export type SlotFiles = Song['slot_media']

const NO_FILES: SlotFiles = {}
export const MEDIA_SLOTS = ['square', 'wide', 'second', 'third', 'fourth', 'fifth', 'sixth', 'closeup'] as const satisfies readonly MediaSlot[]

export const mediaScreen = (upright: boolean): MediaScreen => upright ? 'portrait' : 'landscape'

export const filledSlots = (files: SlotFiles): MediaSlot[] => MEDIA_SLOTS.filter((slot) => files[slot])

type SlotViews = Partial<Record<PickedSlot, SquareView | WideView>>
export interface SlotLayers { covers: SlotFiles; backdrops: SlotFiles }

export const takesBackdrop = (view: SquareView | WideView | undefined): boolean => view === 'tracker'

export function slotLayers(files: SlotFiles, views: SlotViews): SlotLayers {
  const layer = (behind: boolean): SlotFiles => Object.fromEntries(filledSlots(files).filter((slot) => (slot !== 'closeup' && takesBackdrop(views[slot])) === behind).map((slot) => [slot, files[slot]]))
  return { covers: layer(false), backdrops: layer(true) }
}

export interface SlotRecords { slot_media?: SlotFiles; landscape_media?: SlotFiles }

export function screenFiles(layout: AnyLayout | undefined, { slot_media: portrait = NO_FILES, landscape_media: landscape = NO_FILES }: SlotRecords, views: SlotViews): SlotLayers {
  return isUpright(layout) ? slotLayers(portrait, views) : { covers: NO_FILES, backdrops: slotLayers(landscape, views).backdrops }
}

export function withoutFilledViews(settings: MonitorSettings, files: SlotFiles): MonitorSettings {
  const views = filledSlots(files).flatMap((slot) => slot === 'closeup' ? [] : [[`${slot}View`, 'off']])
  return views.length === 0 ? settings : { ...settings, ...Object.fromEntries(views) }
}
