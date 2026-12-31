import type { PortraitDefaults, SlotName, TrackerColors } from '@/lib/api'
import type { EditorSettings, MonitorSettings } from './monitorSettings'
import { uprightOutlines, type OutlinesOff } from './outlines'
import { keptColors } from './trackerColors'
import { UPRIGHT_LAYOUTS, type UprightLayout } from './uprightLayout'
import { SLOTS, drawsSound, savedSources, slotsOf, sourceQuery, type SlotSources, type VisualizerSlots } from './visualizer'

type ChosenViews = Partial<VisualizerSlots>
export interface PortraitSettings extends ChosenViews { layout: UprightLayout; sources: SlotSources; trackerColors: TrackerColors; lyricScale: number; outlinesOff: OutlinesOff; boxTone: 'dark' | 'light' }

const DEFAULT_LAYOUT: UprightLayout = 'panel'

export const UPRIGHT_VIEWS: Record<UprightLayout, VisualizerSlots> = {
  panel: { square: 'radar', wide: 'bars', second: 'graph', third: 'ring', fourth: 'wave', fifth: 'vector', sixth: 'spectrum' },
  cinema: { square: 'ridge', wide: 'bars', second: 'graph', third: 'ring', fourth: 'vector' },
  poster: { square: 'ring', wide: 'bars', second: 'graph', third: 'ridge', fourth: 'wave', fifth: 'vector', sixth: 'spectrum' },
  duo: { square: 'radar', wide: 'heat', second: 'graph', third: 'ring', fourth: 'wave', fifth: 'score' },
  twin: { square: 'ridge', wide: 'bars', second: 'graph', third: 'ring', fourth: 'spectrum' },
  pillar: { square: 'ridge', wide: 'bars', second: 'graph', third: 'ring', fourth: 'wave' }
}

export function portraitSettings(saved: PortraitDefaults | null | undefined): PortraitSettings {
  return {
    layout: saved?.layout ?? DEFAULT_LAYOUT,
    square: saved?.square_view,
    wide: saved?.wide_view,
    second: saved?.second_view,
    third: saved?.third_view,
    fourth: saved?.fourth_view,
    fifth: saved?.fifth_view,
    sixth: saved?.sixth_view,
    sources: savedSources(saved),
    trackerColors: saved?.tracker_colors ?? {},
    lyricScale: saved?.lyric_scale ?? 100,
    outlinesOff: saved?.outlines_off ?? [],
    boxTone: saved?.box_tone ?? 'light'
  }
}

function shownViews(portrait: PortraitSettings): VisualizerSlots {
  const start = UPRIGHT_VIEWS[portrait.layout]
  return {
    square: portrait.square ?? start.square,
    wide: portrait.wide ?? start.wide,
    ...Object.fromEntries(slotsOf(portrait.layout).map((slot) => [slot, portrait[slot] ?? start[slot]]))
  }
}

export function pickedViews(portrait: PortraitSettings, next: VisualizerSlots): ChosenViews {
  const [start, shown] = [UPRIGHT_VIEWS[portrait.layout], shownViews(portrait)]
  return Object.fromEntries((['square', 'wide', ...slotsOf(portrait.layout)] as const).flatMap((slot) => {
    const view = next[slot] ?? 'off'
    return view === shown[slot] ? [] : [[slot, view === start[slot] ? undefined : view]]
  }))
}

function keepsSource(portrait: PortraitSettings, slot: SlotName): boolean {
  const chosen = portrait[slot]
  return chosen ? drawsSound(chosen) : UPRIGHT_LAYOUTS.some((layout) => drawsSound(UPRIGHT_VIEWS[layout][slot]))
}

export function portraitPatch(portrait: PortraitSettings): PortraitDefaults | null {
  const { layout, square, wide, second, third, fourth, fifth, sixth, sources, trackerColors, lyricScale, outlinesOff, boxTone } = portrait
  const outlines = uprightOutlines(outlinesOff)
  const kept = Object.fromEntries(SLOTS.filter((slot) => sources[slot] !== 'both' && keepsSource(portrait, slot)).map((slot) => [slot, sources[slot]]))
  const patch: PortraitDefaults = {
    ...(layout === DEFAULT_LAYOUT ? {} : { layout }),
    ...(square && { square_view: square }),
    ...(wide && { wide_view: wide }),
    ...(second && { second_view: second }),
    ...(third && { third_view: third }),
    ...(fourth && { fourth_view: fourth }),
    ...(fifth && { fifth_view: fifth }),
    ...(sixth && { sixth_view: sixth }),
    ...sourceQuery(kept),
    ...(lyricScale === 100 ? {} : { lyric_scale: lyricScale }),
    ...(outlines.length > 0 ? { outlines_off: outlines } : {}),
    ...(boxTone === 'light' ? {} : { box_tone: boxTone }),
    ...keptColors(trackerColors, (slot) => portrait[slot] === 'tracker')
  }
  return Object.keys(patch).length > 0 ? patch : null
}

export function uprightSettings({ portrait, ...shared }: EditorSettings): MonitorSettings {
  const views = shownViews(portrait)
  return {
    ...shared,
    layout: portrait.layout,
    squareView: views.square,
    wideView: views.wide,
    secondView: views.second,
    thirdView: views.third,
    fourthView: views.fourth,
    fifthView: views.fifth,
    sixthView: views.sixth,
    sources: portrait.sources,
    trackerColors: portrait.trackerColors,
    lyricScale: portrait.lyricScale,
    outlinesOff: portrait.outlinesOff,
    boxTone: portrait.boxTone
  }
}
