import type { LayoutChoice, SquareView } from '@/lib/api'
import type { MonitorSettings } from './monitorSettings'
import { hasSmallSlots } from './visualizer'

export type LayoutSlots = Pick<MonitorSettings, 'layout' | 'boxTone' | 'squareView' | 'wideView' | 'secondView' | 'thirdView' | 'fourthView' | 'sources'>

export function layoutSlots({ layout, boxTone, squareView, wideView, secondView, thirdView, fourthView, sources }: MonitorSettings): LayoutSlots {
  return { layout, boxTone, squareView, wideView, secondView, thirdView, fourthView, sources }
}

const filled = <View extends string>(view: View | 'off' | undefined, fallback: View): View | 'off' => view === undefined || view === 'off' ? fallback : view

const FILLED_SQUARE: Record<LayoutChoice, SquareView> = { tall: 'radar', sheet: 'radar', collage: 'ring', strip: 'radar' }
const FILLED_SECOND: Record<LayoutChoice, SquareView> = { tall: 'graph', sheet: 'trail', collage: 'trail', strip: 'trail' }

function smallSlots(layout: LayoutChoice, { thirdView, fourthView }: LayoutSlots, saved: LayoutChoice | undefined): Pick<LayoutSlots, 'thirdView' | 'fourthView'> {
  if (!hasSmallSlots(layout) || hasSmallSlots(saved)) return { thirdView, fourthView }
  return { thirdView: thirdView ?? 'wave', fourthView: fourthView ?? 'ridge' }
}

export function splitSlots(layout: LayoutChoice, slots: LayoutSlots, saved: LayoutChoice | undefined): LayoutSlots {
  const { layout: current, boxTone, squareView, wideView, secondView, sources } = slots
  const small = smallSlots(layout, slots, saved)
  if (current ?? saved) return { layout, boxTone: boxTone === 'auto' ? 'light' : boxTone, squareView, wideView, secondView, sources, ...small }
  return { layout, boxTone: 'light', squareView: filled(squareView, FILLED_SQUARE[layout]), wideView: filled(wideView, 'bars'), secondView: filled(secondView, FILLED_SECOND[layout]), sources, ...small }
}
