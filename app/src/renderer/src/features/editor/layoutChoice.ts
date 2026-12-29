import type { LayoutChoice, SquareView } from '@/lib/api'
import type { MonitorSettings } from './monitorSettings'
import { smallSlots } from './visualizer'

export type LayoutSlots = Pick<MonitorSettings, 'layout' | 'boxTone' | 'squareView' | 'wideView' | 'secondView' | 'thirdView' | 'fourthView' | 'fifthView' | 'sources'>

export function layoutSlots({ layout, boxTone, squareView, wideView, secondView, thirdView, fourthView, fifthView, sources }: MonitorSettings): LayoutSlots {
  return { layout, boxTone, squareView, wideView, secondView, thirdView, fourthView, fifthView, sources }
}

const filled = <View extends string>(view: View | 'off' | undefined, fallback: View): View | 'off' => view === undefined || view === 'off' ? fallback : view

const FILLED_SQUARE: Record<LayoutChoice, SquareView> = { tall: 'radar', sheet: 'radar', collage: 'ring', strip: 'radar', gauge: 'radar' }
const FILLED_SECOND: Record<LayoutChoice, SquareView> = { tall: 'graph', sheet: 'trail', collage: 'trail', strip: 'trail', gauge: 'ring' }

type SmallViews = Pick<LayoutSlots, 'thirdView' | 'fourthView' | 'fifthView'>
const FILLED_SMALL: Record<LayoutChoice, SmallViews> = {
  tall: {},
  sheet: {},
  collage: { thirdView: 'wave', fourthView: 'ridge' },
  strip: { thirdView: 'wave', fourthView: 'ridge' },
  gauge: { thirdView: 'ridge', fourthView: 'spectrum', fifthView: 'plexus' }
}

function filledSmall(layout: LayoutChoice, { thirdView, fourthView, fifthView }: LayoutSlots, saved: LayoutChoice | undefined): SmallViews {
  const kept = smallSlots(saved)
  const fallback = FILLED_SMALL[layout]
  return {
    thirdView: thirdView ?? (kept.includes('third') ? undefined : fallback.thirdView),
    fourthView: fourthView ?? (kept.includes('fourth') ? undefined : fallback.fourthView),
    fifthView: fifthView ?? (kept.includes('fifth') ? undefined : fallback.fifthView)
  }
}

export function splitSlots(layout: LayoutChoice, slots: LayoutSlots, saved: LayoutChoice | undefined): LayoutSlots {
  const { layout: current, boxTone, squareView, wideView, secondView, sources } = slots
  const small = filledSmall(layout, slots, saved)
  if (current ?? saved) return { layout, boxTone: boxTone === 'auto' ? 'light' : boxTone, squareView, wideView, secondView, sources, ...small }
  return { layout, boxTone: 'light', squareView: filled(squareView, FILLED_SQUARE[layout]), wideView: filled(wideView, 'bars'), secondView: filled(secondView, FILLED_SECOND[layout]), sources, ...small }
}
