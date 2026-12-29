import type { ExportSettings, LayoutChoice, SmallView, SquareView, WideView } from '@/lib/api'

export interface VisualizerSlots {
  square: SquareView
  wide: WideView
  second?: SquareView
  third?: SmallView
  fourth?: SmallView
}

export const SMALL_VIEWS: readonly SmallView[] = ['off', 'ring', 'spectrum', 'ridge', 'wave']
export const SQUARE_VIEWS: readonly SquareView[] = ['off', 'graph', 'trail', 'radar', 'ring', 'spectrum', 'ridge', 'wave']
export const WIDE_VIEWS: readonly WideView[] = ['off', 'bars', 'heat', 'rhythm']

export const VIEW_NAMES: Record<SquareView | WideView, string> = {
  off: 'Off',
  graph: 'Graph',
  trail: 'Melody Trail',
  radar: 'Radar',
  ring: 'Beat Ring',
  spectrum: 'Spectrum',
  ridge: 'Ridgeline',
  wave: 'Waveform',
  bars: 'Pitch Bars',
  heat: 'Heatmap',
  rhythm: 'Note Highway'
}

export const LAYOUT_NAMES: Record<LayoutChoice | 'full', string> = { full: '전체 배경', tall: '세로 그림', sheet: '가사 판', collage: '콜라주', strip: '띠' }

export const hasSmallSlots = (layout: LayoutChoice | null | undefined): boolean => layout === 'collage' || layout === 'strip'

type SplitFields = Pick<ExportSettings, 'second_view' | 'third_view' | 'fourth_view'>

export function splitViews(layout: LayoutChoice | null | undefined, { second_view, third_view, fourth_view }: Partial<SplitFields>): Pick<VisualizerSlots, 'second' | 'third' | 'fourth'> {
  return {
    ...(layout ? { second: second_view ?? 'off' } : {}),
    ...(hasSmallSlots(layout) ? { third: third_view ?? 'off', fourth: fourth_view ?? 'off' } : {})
  }
}

type VisualizerFields = Pick<ExportSettings, 'pitch_bars' | 'square_view' | 'wide_view'>

export function visualizerSlots(defaults: Partial<VisualizerFields> | null | undefined): VisualizerSlots {
  const legacy = Boolean(defaults?.pitch_bars)
  return {
    square: defaults?.square_view ?? (legacy ? 'radar' : 'off'),
    wide: defaults?.wide_view ?? (legacy ? 'bars' : 'off')
  }
}

export function visualizerOn(slots: VisualizerSlots): boolean {
  return Object.values(slots).some((view) => view !== undefined && view !== 'off')
}

export function visualizerLabel(slots: VisualizerSlots): string {
  return [slots.square, slots.second, slots.third, slots.fourth, slots.wide].filter((view) => view !== undefined && view !== 'off').map((view) => VIEW_NAMES[view]).join(' + ')
}
