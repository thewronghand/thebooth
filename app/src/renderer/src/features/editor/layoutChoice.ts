import type { LayoutChoice, SquareView } from '@/lib/api'
import type { MonitorSettings } from './monitorSettings'

export type LayoutSlots = Pick<MonitorSettings, 'layout' | 'boxTone' | 'squareView' | 'wideView' | 'secondView'>

export function layoutSlots({ layout, boxTone, squareView, wideView, secondView }: MonitorSettings): LayoutSlots {
  return { layout, boxTone, squareView, wideView, secondView }
}

const filled = <View extends string>(view: View | 'off' | undefined, fallback: View): View | 'off' => view === undefined || view === 'off' ? fallback : view

const FILLED_SECOND: Record<LayoutChoice, SquareView> = { tall: 'graph', sheet: 'trail', collage: 'trail', strip: 'trail' }

export function splitSlots(layout: LayoutChoice, { layout: current, boxTone, squareView, wideView, secondView }: LayoutSlots, saved: LayoutChoice | undefined): LayoutSlots {
  if (current ?? saved) return { layout, boxTone: boxTone === 'auto' ? 'light' : boxTone, squareView, wideView, secondView }
  return { layout, boxTone: 'light', squareView: filled(squareView, 'radar'), wideView: filled(wideView, 'bars'), secondView: filled(secondView, FILLED_SECOND[layout]) }
}
