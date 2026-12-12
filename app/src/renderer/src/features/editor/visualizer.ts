import type { ExportSettings, SquareView, WideView } from '@/lib/api'

export interface VisualizerSlots {
  square: SquareView
  wide: WideView
}

export const SQUARE_VIEWS: readonly SquareView[] = ['off', 'graph', 'trail', 'radar']
export const WIDE_VIEWS: readonly WideView[] = ['off', 'bars', 'heat', 'rhythm']

export const VIEW_NAMES: Record<SquareView | WideView, string> = {
  off: '끄기',
  graph: '그래프',
  trail: '멜로디 트레일',
  radar: '레이더',
  bars: '음정 막대',
  heat: '히트맵',
  rhythm: '리듬게임'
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
  return slots.square !== 'off' || slots.wide !== 'off'
}

export function visualizerLabel(slots: VisualizerSlots): string {
  return [slots.square, slots.wide].filter((view) => view !== 'off').map((view) => VIEW_NAMES[view]).join(' + ')
}
