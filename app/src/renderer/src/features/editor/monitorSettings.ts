import type { BoxTone, ExportSettings, LayoutChoice, ScreenSettingsPatch, ScreenTheme, Song, SmallView, SquareView, VideoBackground, WideView } from '@/lib/api'
import { SLOTS, smallSlots, savedSources, splitViews, usedSources, visualizerSlots, type SlotSources, type SmallSlot } from './visualizer'

export interface MonitorSettings {
  background: VideoBackground
  resolution: ExportSettings['resolution']
  box: boolean
  boxOpacity: number
  boxTone: BoxTone
  ruby?: boolean
  titleCard?: { seconds: number } | null
  countdown?: { min_gap: number } | null
  squareView?: SquareView
  wideView?: WideView
  secondView?: SquareView
  thirdView?: SmallView
  fourthView?: SmallView
  fifthView?: SmallView
  sources?: SlotSources
  layout?: LayoutChoice
  lyricScale?: number
  screenTheme?: ScreenTheme
  screenDots?: boolean
}

export function splitLayout({ layout, background }: { layout?: LayoutChoice | null; background: VideoBackground }): LayoutChoice | undefined {
  return background === 'solid' ? undefined : layout ?? undefined
}

export function selectedBackground(choice: VideoBackground | null | undefined, video: boolean, image: boolean): VideoBackground {
  const selected = choice ?? (video ? 'source' : image ? 'image' : 'solid')
  if (selected === 'source' && !video) throw new Error('원본 영상이 없습니다.')
  if (selected === 'image' && !image) throw new Error('배경 이미지가 없습니다.')
  return selected
}

export function initialMonitorSettings(song: Song): MonitorSettings {
  const video = Boolean(song.source?.video); const image = Boolean(song.background)
  let background: VideoBackground
  const slots = visualizerSlots(song.export_defaults)
  try { background = selectedBackground(song.export_defaults?.background, video, image) }
  catch { background = selectedBackground(null, video, image) }
  return {
    background,
    resolution: song.export_defaults?.resolution ?? '1280x720',
    box: song.export_defaults?.box ?? (background !== 'solid'),
    boxOpacity: song.export_defaults?.box_opacity ?? 60,
    boxTone: song.export_defaults?.box_tone ?? 'dark',
    ruby: song.export_defaults?.ruby ?? false,
    titleCard: song.export_defaults?.title_card ?? null,
    countdown: song.export_defaults?.countdown ?? null,
    squareView: slots.square,
    wideView: slots.wide,
    secondView: song.export_defaults?.second_view ?? 'off',
    thirdView: song.export_defaults?.third_view,
    fourthView: song.export_defaults?.fourth_view,
    fifthView: song.export_defaults?.fifth_view,
    sources: savedSources(song.export_defaults),
    layout: song.export_defaults?.layout,
    lyricScale: song.export_defaults?.lyric_scale ?? 100,
    screenTheme: song.export_defaults?.screen_theme,
    screenDots: song.export_defaults?.screen_dots
  }
}

function savedSecondView({ layout, secondView }: MonitorSettings): SquareView | null {
  return layout === undefined || secondView === undefined || secondView === 'off' ? null : secondView
}

function savedSmallView(settings: MonitorSettings, slot: SmallSlot): SmallView | null {
  const view = settings[`${slot}View`]
  return !smallSlots(settings.layout).includes(slot) || view === undefined || view === 'off' ? null : view
}

export function drawnSources({ layout, squareView, secondView, thirdView, fourthView, fifthView, sources = {} }: MonitorSettings): SlotSources {
  return usedSources({ square: squareView, ...splitViews(layout, { second_view: secondView, third_view: thirdView, fourth_view: fourthView, fifth_view: fifthView }) }, sources)
}

export function screenPatch(applied: MonitorSettings, draft: MonitorSettings): ScreenSettingsPatch {
  const patch: ScreenSettingsPatch = {}
  if (draft.resolution !== applied.resolution) patch.resolution = draft.resolution
  if (draft.background !== applied.background) { patch.background = draft.background; patch.box = draft.box }
  if (draft.box !== applied.box) patch.box = draft.box
  if (draft.boxOpacity !== applied.boxOpacity) patch.box_opacity = draft.boxOpacity
  if (draft.boxTone !== applied.boxTone) patch.box_tone = draft.boxTone
  if (Boolean(draft.ruby) !== Boolean(applied.ruby)) patch.ruby = Boolean(draft.ruby)
  if (draft.titleCard?.seconds !== applied.titleCard?.seconds) patch.title_card = draft.titleCard ?? null
  if (draft.countdown?.min_gap !== applied.countdown?.min_gap) patch.countdown = draft.countdown ?? null
  if (draft.squareView && draft.squareView !== applied.squareView) patch.square_view = draft.squareView
  if (draft.wideView && draft.wideView !== applied.wideView) patch.wide_view = draft.wideView
  if (draft.layout !== applied.layout) patch.layout = draft.layout ?? null
  if (savedSecondView(draft) !== savedSecondView(applied)) patch.second_view = savedSecondView(draft)
  for (const slot of ['third', 'fourth', 'fifth'] as const) {
    const view = savedSmallView(draft, slot)
    if (view !== savedSmallView(applied, slot)) patch[`${slot}_view`] = view
  }
  const [before, after] = [drawnSources(applied), drawnSources(draft)]
  for (const slot of SLOTS) if (after[slot] !== before[slot]) patch[`${slot}_source`] = after[slot] ?? null
  if (draft.lyricScale && draft.lyricScale !== applied.lyricScale) patch.lyric_scale = draft.lyricScale === 100 ? null : draft.lyricScale
  if (draft.screenTheme !== applied.screenTheme) patch.screen_theme = draft.screenTheme ?? null
  if (draft.screenDots !== applied.screenDots) patch.screen_dots = draft.screenDots ?? null
  return patch
}
