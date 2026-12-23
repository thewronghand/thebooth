import type { BoxTone, ExportSettings, ScreenSettingsPatch, Song, SquareView, VideoBackground, VisualizerStyle, WideView } from '@/lib/api'
import { visualizerSlots } from './visualizer'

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
  visualizerStyle?: VisualizerStyle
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
    visualizerStyle: song.export_defaults?.visualizer_style ?? 'smooth'
  }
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
  if (draft.visualizerStyle && draft.visualizerStyle !== applied.visualizerStyle) patch.visualizer_style = draft.visualizerStyle
  return patch
}
