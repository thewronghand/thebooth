import type { PortraitDefaults, SlotName, TrackerColor, TrackerColors } from '@/lib/api'
import type { Tone } from './live/palette'
import { SLOTS } from './visualizer'

export type Swatch = Exclude<TrackerColor, 'auto'>

export const SWATCHES: Readonly<Record<Swatch, { name: string } & Readonly<Record<Tone, string>>>> = {
  red: { name: '빨강', dark: '#ff9d94', light: '#a8261c' },
  orange: { name: '주황', dark: '#ffb981', light: '#8f4208' },
  yellow: { name: '노랑', dark: '#f4d675', light: '#6b5300' },
  green: { name: '초록', dark: '#a5dd9b', light: '#24662b' },
  teal: { name: '청록', dark: '#86d9cc', light: '#0d6259' },
  blue: { name: '파랑', dark: '#9cc7ff', light: '#1f4fa8' },
  purple: { name: '보라', dark: '#c9b5ff', light: '#5f3aa6' },
  pink: { name: '분홍', dark: '#ffabd0', light: '#a32463' }
}
export const SWATCH_NAMES = Object.keys(SWATCHES) as Swatch[]
export const TRACKER_COLORS: readonly TrackerColor[] = ['auto', ...SWATCH_NAMES]

export function keptColors(colors: TrackerColors, isTracker: (slot: SlotName) => boolean): Pick<PortraitDefaults, 'tracker_colors'> {
  const kept = SLOTS.flatMap((slot) => colors[slot] && isTracker(slot) ? [[slot, colors[slot]] as const] : [])
  return kept.length > 0 ? { tracker_colors: Object.fromEntries(kept) } : {}
}
