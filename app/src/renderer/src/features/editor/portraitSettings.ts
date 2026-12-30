import type { PortraitDefaults } from '@/lib/api'
import type { EditorSettings, MonitorSettings } from './monitorSettings'
import { savedOutlines, type OutlinesOff } from './outlines'
import { savedSources, sourceQuery, usedSources, type SlotSources, type VisualizerSlots } from './visualizer'

type PortraitViews = Required<VisualizerSlots>
export interface PortraitSettings extends PortraitViews { sources: SlotSources; lyricScale: number; outlinesOff: OutlinesOff; boxTone: 'dark' | 'light' }

export const PORTRAIT_VIEWS = {
  square: 'radar',
  wide: 'bars',
  second: 'graph',
  third: 'ring',
  fourth: 'wave',
  fifth: 'vector',
  sixth: 'spectrum'
} as const satisfies PortraitViews

export function portraitSettings(saved: PortraitDefaults | null | undefined): PortraitSettings {
  return {
    square: saved?.square_view ?? PORTRAIT_VIEWS.square,
    wide: saved?.wide_view ?? PORTRAIT_VIEWS.wide,
    second: saved?.second_view ?? PORTRAIT_VIEWS.second,
    third: saved?.third_view ?? PORTRAIT_VIEWS.third,
    fourth: saved?.fourth_view ?? PORTRAIT_VIEWS.fourth,
    fifth: saved?.fifth_view ?? PORTRAIT_VIEWS.fifth,
    sixth: saved?.sixth_view ?? PORTRAIT_VIEWS.sixth,
    sources: savedSources(saved),
    lyricScale: saved?.lyric_scale ?? 100,
    outlinesOff: saved?.outlines_off ?? [],
    boxTone: saved?.box_tone ?? 'light'
  }
}

export function portraitPatch({ sources, lyricScale, outlinesOff, boxTone, ...views }: PortraitSettings): PortraitDefaults | null {
  const outlines = savedOutlines('panel', outlinesOff)
  const patch: PortraitDefaults = {
    ...(views.square === PORTRAIT_VIEWS.square ? {} : { square_view: views.square }),
    ...(views.wide === PORTRAIT_VIEWS.wide ? {} : { wide_view: views.wide }),
    ...(views.second === PORTRAIT_VIEWS.second ? {} : { second_view: views.second }),
    ...(views.third === PORTRAIT_VIEWS.third ? {} : { third_view: views.third }),
    ...(views.fourth === PORTRAIT_VIEWS.fourth ? {} : { fourth_view: views.fourth }),
    ...(views.fifth === PORTRAIT_VIEWS.fifth ? {} : { fifth_view: views.fifth }),
    ...(views.sixth === PORTRAIT_VIEWS.sixth ? {} : { sixth_view: views.sixth }),
    ...sourceQuery(usedSources(views, sources)),
    ...(lyricScale === 100 ? {} : { lyric_scale: lyricScale }),
    ...(outlines.length > 0 ? { outlines_off: outlines } : {}),
    ...(boxTone === 'light' ? {} : { box_tone: boxTone })
  }
  return Object.keys(patch).length > 0 ? patch : null
}

export function uprightSettings({ portrait, ...shared }: EditorSettings): MonitorSettings {
  return {
    ...shared,
    layout: 'panel',
    squareView: portrait.square,
    wideView: portrait.wide,
    secondView: portrait.second,
    thirdView: portrait.third,
    fourthView: portrait.fourth,
    fifthView: portrait.fifth,
    sixthView: portrait.sixth,
    sources: portrait.sources,
    lyricScale: portrait.lyricScale,
    outlinesOff: portrait.outlinesOff,
    boxTone: portrait.boxTone
  }
}
