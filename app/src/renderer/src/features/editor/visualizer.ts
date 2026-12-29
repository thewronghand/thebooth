import type { ExportSettings, LayoutChoice, SquareView, WideView } from '@/lib/api'

export interface VisualizerSlots {
  square: SquareView
  wide: WideView
  second?: SquareView
}

export const SQUARE_VIEWS: readonly SquareView[] = ['off', 'graph', 'trail', 'radar']
export const WIDE_VIEWS: readonly WideView[] = ['off', 'bars', 'heat', 'rhythm']

export const VIEW_NAMES: Record<SquareView | WideView, string> = {
  off: 'Off',
  graph: 'Graph',
  trail: 'Melody Trail',
  radar: 'Radar',
  bars: 'Pitch Bars',
  heat: 'Heatmap',
  rhythm: 'Note Highway'
}

export const LAYOUT_NAMES: Record<LayoutChoice | 'full', string> = { full: '전체 배경', tall: '세로 그림', sheet: '가사 판', collage: '콜라주', strip: '띠' }

type VisualizerFields = Pick<ExportSettings, 'pitch_bars' | 'square_view' | 'wide_view'>

export function visualizerSlots(defaults: Partial<VisualizerFields> | null | undefined): VisualizerSlots {
  const legacy = Boolean(defaults?.pitch_bars)
  return {
    square: defaults?.square_view ?? (legacy ? 'radar' : 'off'),
    wide: defaults?.wide_view ?? (legacy ? 'bars' : 'off')
  }
}

export function visualizerOn(slots: VisualizerSlots): boolean {
  return slots.square !== 'off' || slots.wide !== 'off' || (slots.second ?? 'off') !== 'off'
}

export function visualizerLabel(slots: VisualizerSlots): string {
  return [slots.square, slots.second ?? 'off', slots.wide].filter((view) => view !== 'off').map((view) => VIEW_NAMES[view]).join(' + ')
}
