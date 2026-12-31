import type { AnyLayout, BoxTone, ExportDefaults, ExportSettings, LayoutChoice, ScreenSettingsPatch, ScreenTheme, SlotName, Song, SmallView, SquareView, TrackerColors, VideoBackground, WideView } from '@/lib/api'
import { landscapeOutlines, type OutlinesOff } from './outlines'
import { portraitPatch, portraitSettings, type PortraitSettings } from './portraitSettings'
import { keptColors } from './trackerColors'
import { isUpright } from './uprightLayout'
import { slotsOf, savedSources, splitViews, usedSources, visualizerSlots, type SlotSources } from './visualizer'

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
  sixthView?: SmallView
  sources?: SlotSources
  trackerColors?: TrackerColors
  layout?: AnyLayout
  lyricScale?: number
  outlinesOff?: OutlinesOff
  screenTheme?: ScreenTheme
  screenDots?: boolean
  lyrics?: boolean
}

export interface EditorSettings extends MonitorSettings {
  layout?: LayoutChoice
  portrait: PortraitSettings
}

export function splitLayout<Layout extends AnyLayout>({ layout, background }: { layout?: Layout | null; background: VideoBackground }): Layout | undefined {
  return background === 'solid' && !isUpright(layout) ? undefined : layout ?? undefined
}

export function selectedBackground(choice: VideoBackground | null | undefined, video: boolean, image: boolean): VideoBackground {
  const selected = choice ?? (video ? 'source' : image ? 'image' : 'solid')
  if (selected === 'source' && !video) throw new Error('원본 영상이 없습니다.')
  if (selected === 'image' && !image) throw new Error('배경 이미지가 없습니다.')
  return selected
}

export function initialMonitorSettings(song: Pick<Song, 'source' | 'background'> & { export_defaults: Partial<ExportDefaults> | null }): EditorSettings {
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
    secondView: song.export_defaults?.second_view,
    thirdView: song.export_defaults?.third_view,
    fourthView: song.export_defaults?.fourth_view,
    fifthView: song.export_defaults?.fifth_view,
    sources: savedSources(song.export_defaults),
    trackerColors: song.export_defaults?.tracker_colors ?? {},
    layout: song.export_defaults?.layout,
    lyricScale: song.export_defaults?.lyric_scale ?? 100,
    outlinesOff: song.export_defaults?.outlines_off ?? [],
    screenTheme: song.export_defaults?.screen_theme,
    screenDots: song.export_defaults?.screen_dots,
    portrait: portraitSettings(song.export_defaults?.portrait)
  }
}

const LANDSCAPE_SLOTS = ['square', 'second', 'third', 'fourth', 'fifth'] as const
type LandscapeSplit = Exclude<(typeof LANDSCAPE_SLOTS)[number], 'square'>

function savedView<Slot extends LandscapeSplit>(settings: MonitorSettings, slot: Slot): NonNullable<MonitorSettings[`${Slot}View`]> | null {
  const view = settings[`${slot}View`]
  return !slotsOf(settings.layout).includes(slot) || view === undefined || view === 'off' ? null : view
}

export function drawnSources({ layout, squareView, secondView, thirdView, fourthView, fifthView, sixthView, sources = {} }: MonitorSettings): SlotSources {
  return usedSources({ square: squareView, ...splitViews(layout, { second_view: secondView, third_view: thirdView, fourth_view: fourthView, fifth_view: fifthView, sixth_view: sixthView }) }, sources)
}

function drawnColors(settings: MonitorSettings): TrackerColors | null {
  const isTracker = (slot: SlotName): boolean => slot === 'square' ? settings.squareView === 'tracker' : slot !== 'sixth' && savedView(settings, slot) === 'tracker'
  return keptColors(settings.trackerColors ?? {}, isTracker).tracker_colors ?? null
}

const sameList = (one: readonly string[], other: readonly string[]): boolean => one.join() === other.join()

export function screenPatch(applied: EditorSettings, draft: EditorSettings): ScreenSettingsPatch {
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
  if (savedView(draft, 'second') !== savedView(applied, 'second')) patch.second_view = savedView(draft, 'second')
  for (const slot of ['third', 'fourth', 'fifth'] as const) {
    const view = savedView(draft, slot)
    if (view !== savedView(applied, slot)) patch[`${slot}_view`] = view
  }
  const [before, after] = [drawnSources(applied), drawnSources(draft)]
  for (const slot of LANDSCAPE_SLOTS) if (after[slot] !== before[slot]) patch[`${slot}_source`] = after[slot] ?? null
  const colors = drawnColors(draft)
  if (JSON.stringify(colors) !== JSON.stringify(drawnColors(applied))) patch.tracker_colors = colors
  if (draft.lyricScale && draft.lyricScale !== applied.lyricScale) patch.lyric_scale = draft.lyricScale === 100 ? null : draft.lyricScale
  const outlines = landscapeOutlines(draft.layout, draft.outlinesOff)
  if (!sameList(outlines, landscapeOutlines(applied.layout, applied.outlinesOff))) patch.outlines_off = outlines.length > 0 ? outlines : null
  if (draft.screenTheme !== applied.screenTheme) patch.screen_theme = draft.screenTheme ?? null
  if (draft.screenDots !== applied.screenDots) patch.screen_dots = draft.screenDots ?? null
  const [uprightBefore, uprightAfter] = [portraitPatch(applied.portrait), portraitPatch(draft.portrait)]
  if (JSON.stringify(uprightAfter) !== JSON.stringify(uprightBefore)) patch.portrait = uprightAfter
  return patch
}
