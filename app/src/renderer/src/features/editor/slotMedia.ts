import type { AnyLayout, MediaSlot, Song } from '@/lib/api'
import type { MonitorSettings } from './monitorSettings'
import { isUpright } from './uprightLayout'

export type SlotFiles = Song['slot_media']

const NO_FILES: SlotFiles = {}
export const MEDIA_SLOTS = ['square', 'wide', 'second', 'third', 'fourth', 'fifth', 'sixth', 'closeup'] as const satisfies readonly MediaSlot[]

export const slotFiles = (layout: AnyLayout | undefined, files: SlotFiles = NO_FILES): SlotFiles => isUpright(layout) ? files : NO_FILES

export const filledSlots = (files: SlotFiles): MediaSlot[] => MEDIA_SLOTS.filter((slot) => files[slot])

export function withoutFilledViews(settings: MonitorSettings, files: SlotFiles): MonitorSettings {
  const views = filledSlots(files).flatMap((slot) => slot === 'closeup' ? [] : [[`${slot}View`, 'off']])
  return views.length === 0 ? settings : { ...settings, ...Object.fromEntries(views) }
}
