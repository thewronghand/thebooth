import type { ExportSettings, LayoutChoice, SlotName, SmallView, SoundSource, SourceQuery, SquareView, WideView } from '@/lib/api'

export interface VisualizerSlots {
  square: SquareView
  wide: WideView
  second?: SquareView
  third?: SmallView
  fourth?: SmallView
}
export type SlotSources = Partial<Record<SlotName, SoundSource>>

export const SLOTS: readonly SlotName[] = ['square', 'second', 'third', 'fourth']
export const SOURCE_NAMES: Record<SoundSource, string> = { vocals: '보컬', mr: 'MR', both: '보컬+MR' }
const SOUND_VIEWS: ReadonlySet<SquareView | undefined> = new Set<SquareView>(['spectrum', 'ridge', 'wave'])
export const drawsSound = (view: SquareView | undefined): boolean => SOUND_VIEWS.has(view)

export function usedSources(slots: Partial<VisualizerSlots>, sources: SlotSources): SlotSources {
  return Object.fromEntries(SLOTS.flatMap((slot) => {
    const source = sources[slot] ?? 'both'
    return drawsSound(slots[slot]) && source !== 'both' ? [[slot, source]] : []
  }))
}

export function savedSources(fields: { [Field in keyof SourceQuery]?: SoundSource | null } | null | undefined): SlotSources {
  return Object.fromEntries(SLOTS.flatMap((slot) => {
    const source = fields?.[`${slot}_source`]
    return source ? [[slot, source]] : []
  }))
}

export function sourceQuery(sources: SlotSources): SourceQuery {
  return Object.fromEntries(SLOTS.flatMap((slot) => sources[slot] ? [[`${slot}_source`, sources[slot]]] : []))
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
