import type { AnyLayout, ExportSettings, SlotName, SmallView, SoundSource, SourceQuery, SquareView, VisualizerStyle, WideView } from '@/lib/api'

export interface VisualizerSlots {
  square: SquareView
  wide: WideView
  second?: SquareView
  third?: SmallView
  fourth?: SmallView
  fifth?: SmallView
  sixth?: SmallView
}
export type SplitSlot = Exclude<SlotName, 'square'>
export type SlotSources = Partial<Record<SlotName, SoundSource>>

export const SLOTS: readonly SlotName[] = ['square', 'second', 'third', 'fourth', 'fifth', 'sixth']
export const SOURCE_NAMES: Record<SoundSource, string> = { vocals: '보컬', mr: 'MR', both: '보컬+MR' }
const SOUNDLESS_VIEWS: ReadonlySet<SquareView> = new Set<SquareView>(['off', 'graph', 'trail', 'radar', 'ring'])
export const drawsSound = (view: SquareView | undefined): boolean => view !== undefined && !SOUNDLESS_VIEWS.has(view)

export type CraftStyle = 'synth' | 'dither' | 'akira' | 'jelly' | 'riso'
export type PaintStyle = VisualizerStyle | CraftStyle
const DOTTED_STYLES: ReadonlySet<PaintStyle> = new Set<PaintStyle>(['dots', 'rpg', 'dither'])
export const drawsDots = (style: PaintStyle, dots?: boolean | null): boolean => dots ?? DOTTED_STYLES.has(style)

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

type LargeView = Exclude<SquareView, SmallView>
export interface ViewGroup<View extends SquareView | WideView> { name: string; views: readonly View[] }

const LARGE_VIEWS: readonly LargeView[] = ['graph', 'trail', 'radar']
export const BASIC_VIEWS: readonly SmallView[] = ['ring', 'spectrum', 'ridge', 'wave']
export const ART_GROUPS: readonly ViewGroup<SmallView>[] = [
  { name: 'Light', views: ['curtain', 'kurage', 'drift'] },
  { name: 'Sheet', views: ['string', 'ridge_print'] },
  { name: 'Meters', views: ['spectrum_ink', 'vector', 'glide', 'polygraph', 'radiant'] },
  { name: 'Scenes', views: ['tracker', 'plexus', 'trace', 'score', 'flow'] },
  { name: 'Future', views: ['starwords', 'berries', 'roots', 'form', 'constellation'] },
  { name: 'Type', views: ['scatter', 'tumbler'] },
  { name: 'Charts', views: ['halftone', 'census'] },
  { name: 'Atlas', views: ['isobar', 'tally', 'field_note'] },
  { name: 'MIDI', views: ['thread', 'unravel', 'listening_score', 'arcs', 'ledger', 'monotype', 'keys'] }
]
const ART_VIEWS = ART_GROUPS.flatMap(({ views }) => views)
export const SMALL_VIEWS: readonly SmallView[] = ['off', ...BASIC_VIEWS, ...ART_VIEWS]
export const SQUARE_VIEWS: readonly SquareView[] = [...LARGE_VIEWS, ...SMALL_VIEWS]
const LARGE_GROUPS: readonly ViewGroup<SquareView>[] = [{ name: '기본', views: ['off', ...LARGE_VIEWS, ...BASIC_VIEWS] }, ...ART_GROUPS]
const SMALL_GROUPS: readonly ViewGroup<SquareView>[] = [{ name: '기본', views: ['off', ...BASIC_VIEWS] }, ...ART_GROUPS]
export const viewGroups = (small: boolean): readonly ViewGroup<SquareView>[] => small ? SMALL_GROUPS : LARGE_GROUPS
export const WIDE_VIEWS: readonly WideView[] = ['off', 'bars', 'heat', 'rhythm']
export const WIDE_GROUPS: readonly ViewGroup<WideView>[] = [{ name: '기본', views: WIDE_VIEWS }]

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
  rhythm: 'Note Highway',
  curtain: 'Curtain',
  kurage: 'Kurage',
  drift: 'Drift',
  string: 'String',
  ridge_print: 'Ridge Print',
  spectrum_ink: 'Spectrum Ink',
  vector: 'Vector',
  glide: 'Glide',
  polygraph: 'Polygraph',
  radiant: 'Radiant',
  tracker: 'Tracker',
  plexus: 'Plexus',
  trace: 'Trace',
  score: 'Score',
  flow: 'Flow',
  starwords: 'Starwords',
  berries: 'Berries',
  roots: 'Roots',
  form: 'Form',
  constellation: 'Constellation',
  scatter: 'Scatter',
  tumbler: 'Tumbler',
  halftone: 'Halftone',
  census: 'Census',
  isobar: 'Isobar',
  tally: 'Tally',
  field_note: 'Field Note',
  thread: 'Thread',
  unravel: 'Unravel',
  listening_score: 'Listening Score',
  arcs: 'Arcs',
  ledger: 'Ledger',
  monotype: 'Monotype',
  keys: 'Keys'
}

export const LAYOUT_NAMES: Record<AnyLayout | 'full', string> = { full: '전체 배경', tall: '세로 그림', sheet: '가사 판', collage: '콜라주', strip: '띠', gauge: '계기 가득', scene: '그림 크게', panel: '계기판', cinema: '영상 위', poster: '긴 그림', duo: '그림 두 칸', twin: '위아래 그림', pillar: '그림 기둥' }

const SPLIT_SLOTS: Record<AnyLayout, readonly SplitSlot[]> = {
  tall: ['second'],
  sheet: ['second'],
  collage: ['second', 'third', 'fourth'],
  strip: ['second', 'third', 'fourth'],
  gauge: ['second', 'third', 'fourth', 'fifth'],
  scene: ['third', 'fourth'],
  panel: ['second', 'third', 'fourth', 'fifth', 'sixth'],
  cinema: ['second', 'third', 'fourth'],
  poster: ['second', 'third', 'fourth', 'fifth', 'sixth'],
  duo: ['second', 'third', 'fourth', 'fifth'],
  twin: ['second', 'third', 'fourth'],
  pillar: ['second', 'third', 'fourth']
}
export const slotsOf = (layout: AnyLayout | null | undefined): readonly SplitSlot[] => layout ? SPLIT_SLOTS[layout] : []

type SplitFields = { [Slot in SplitSlot as `${Slot}_view`]?: VisualizerSlots[Slot] | null }

export function splitViews(layout: AnyLayout | null | undefined, views: SplitFields): Pick<VisualizerSlots, SplitSlot> {
  return Object.fromEntries(slotsOf(layout).map((slot) => [slot, views[`${slot}_view`] ?? 'off']))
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
  return [slots.square, slots.second, slots.third, slots.fourth, slots.fifth, slots.sixth, slots.wide].filter((view) => view !== undefined && view !== 'off').map((view) => VIEW_NAMES[view]).join(' + ')
}
