import type { LayoutChoice } from '@/lib/api'
import type { MonitorSettings } from './monitorSettings'

export type LayoutSlots = Pick<MonitorSettings, 'layout' | 'boxTone' | 'squareView' | 'wideView' | 'secondView'>

export function layoutSlots({ layout, boxTone, squareView, wideView, secondView }: MonitorSettings): LayoutSlots {
  return { layout, boxTone, squareView, wideView, secondView }
}

const filled = <View extends string>(view: View | 'off' | undefined, fallback: View): View | 'off' => view === undefined || view === 'off' ? fallback : view

export function tallSlots({ boxTone, squareView, wideView, secondView }: LayoutSlots, saved: LayoutChoice | undefined): LayoutSlots {
  if (saved === 'tall') return { layout: 'tall', boxTone: boxTone === 'auto' ? 'light' : boxTone, squareView, wideView, secondView }
  return { layout: 'tall', boxTone: 'light', squareView: filled(squareView, 'radar'), wideView: filled(wideView, 'bars'), secondView: filled(secondView, 'graph') }
}
