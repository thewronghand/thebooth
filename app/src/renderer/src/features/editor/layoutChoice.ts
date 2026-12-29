import type { LayoutChoice, SquareView, WideView } from '@/lib/api'
import type { MonitorSettings } from './monitorSettings'
import { slotsOf } from './visualizer'

export type LayoutSlots = Pick<MonitorSettings, 'layout' | 'boxTone' | 'squareView' | 'wideView' | 'secondView' | 'thirdView' | 'fourthView' | 'fifthView' | 'sources'>

export function layoutSlots({ layout, boxTone, squareView, wideView, secondView, thirdView, fourthView, fifthView, sources }: MonitorSettings): LayoutSlots {
  return { layout, boxTone, squareView, wideView, secondView, thirdView, fourthView, fifthView, sources }
}

const filled = <View extends string>(view: View | 'off' | undefined, fallback: View): View | 'off' => view === undefined || view === 'off' ? fallback : view

const FILLED_SQUARE: Record<LayoutChoice, SquareView> = { tall: 'radar', sheet: 'radar', collage: 'ring', strip: 'radar', gauge: 'radar', scene: 'graph' }
const FILLED_WIDE: Record<LayoutChoice, WideView> = { tall: 'bars', sheet: 'bars', collage: 'bars', strip: 'bars', gauge: 'bars', scene: 'rhythm' }
const FILLED_SECOND: Partial<Record<LayoutChoice, SquareView>> = { tall: 'graph', sheet: 'trail', collage: 'trail', strip: 'trail', gauge: 'ridge' }

type SmallViews = Pick<LayoutSlots, 'thirdView' | 'fourthView' | 'fifthView'>
const FILLED_SMALL: Record<LayoutChoice, SmallViews> = {
  tall: {},
  sheet: {},
  collage: { thirdView: 'wave', fourthView: 'ridge' },
  strip: { thirdView: 'wave', fourthView: 'ridge' },
  gauge: { thirdView: 'ring', fourthView: 'spectrum', fifthView: 'plexus' },
  scene: { thirdView: 'spectrum', fourthView: 'ring' }
}

function filledSmall(layout: LayoutChoice, { thirdView, fourthView, fifthView }: LayoutSlots, saved: LayoutChoice | undefined): SmallViews {
  const kept = slotsOf(saved)
  const fallback = FILLED_SMALL[layout]
  return {
    thirdView: thirdView ?? (kept.includes('third') ? undefined : fallback.thirdView),
    fourthView: fourthView ?? (kept.includes('fourth') ? undefined : fallback.fourthView),
    fifthView: fifthView ?? (kept.includes('fifth') ? undefined : fallback.fifthView)
  }
}

function filledSecond(layout: LayoutChoice, { layout: current, secondView }: LayoutSlots, saved: LayoutChoice | undefined): SquareView | undefined {
  const fallback = FILLED_SECOND[layout]
  const chosen = [current, saved].some((from) => slotsOf(from).includes('second'))
  return chosen || !fallback ? secondView : filled(secondView, fallback)
}

export function splitSlots(layout: LayoutChoice, slots: LayoutSlots, saved: LayoutChoice | undefined): LayoutSlots {
  const { layout: current, boxTone, squareView, wideView, sources } = slots
  const secondView = filledSecond(layout, slots, saved)
  const small = filledSmall(layout, slots, saved)
  if (current ?? saved) return { layout, boxTone: boxTone === 'auto' ? 'light' : boxTone, squareView, wideView, secondView, sources, ...small }
  return { layout, boxTone: 'light', squareView: filled(squareView, FILLED_SQUARE[layout]), wideView: filled(wideView, FILLED_WIDE[layout]), secondView, sources, ...small }
}
