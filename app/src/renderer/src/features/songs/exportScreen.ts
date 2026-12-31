import { initialMonitorSettings, splitLayout, type MonitorSettings } from '@/features/editor/monitorSettings'
import { subtitlesDrawOutlines } from '@/features/editor/outlines'
import { uprightSettings } from '@/features/editor/portraitSettings'
import { screenFiles, withoutFilledViews, type SlotFiles } from '@/features/editor/slotMedia'
import { LAYOUT_NAMES, splitViews, visualizerLabel, visualizerSlots, type VisualizerSlots } from '@/features/editor/visualizer'
import type { BoxTone, ExportSettings, Orientation, Song } from '@/lib/api'
import { boxEnabled, hasAlignedLyrics, hasNotes, screenThemeSummary, selectedBackground } from './songLogic'

function withoutNulls<Values extends object>(values: Values): { [Key in keyof Values]?: NonNullable<Values[Key]> } {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null)) as { [Key in keyof Values]?: NonNullable<Values[Key]> }
}

export function exportScreen(song: Song, form: ExportSettings, orientation: Orientation): MonitorSettings {
  const chosen = initialMonitorSettings({ ...song, export_defaults: { ...withoutNulls(form), background: selectedBackground(form, song) } })
  return { ...(orientation === 'portrait' ? uprightSettings(chosen) : chosen), lyrics: form.lyrics !== false }
}

const BOX_TONES: Record<BoxTone, string> = { dark: '어두운', light: '밝은', auto: '배경에 맞춘' }
const BACKGROUNDS = { source: '원본 영상', image: '배경 이미지', solid: '단색' }

interface Drawn { size: string; layout: MonitorSettings['layout']; tone: BoxTone; views: VisualizerSlots; files: SlotFiles; lyricScale: number; off: NonNullable<MonitorSettings['outlinesOff']> }

function uprightDrawn(song: Song, form: ExportSettings): Drawn {
  const settings = exportScreen(song, form, 'portrait')
  const { covers: files } = screenFiles(settings.layout, song, { square: settings.squareView, second: settings.secondView, third: settings.thirdView, fourth: settings.fourthView, fifth: settings.fifthView, sixth: settings.sixthView })
  const seen = withoutFilledViews(settings, files)
  const split = splitViews(settings.layout, { second_view: seen.secondView, third_view: seen.thirdView, fourth_view: seen.fourthView, fifth_view: seen.fifthView, sixth_view: seen.sixthView })
  const [width, height] = form.resolution.split('x')
  return { size: `${height}×${width}`, layout: settings.layout, tone: settings.boxTone, views: { square: seen.squareView ?? 'off', wide: seen.wideView ?? 'off', ...split }, files, lyricScale: settings.lyricScale ?? 100, off: settings.outlinesOff ?? [] }
}

function landscapeDrawn(song: Song, form: ExportSettings): Drawn {
  const layout = splitLayout({ layout: form.layout, background: selectedBackground(form, song) })
  return { size: form.resolution.replace('x', '×'), layout, tone: form.box_tone ?? 'dark', views: { ...visualizerSlots(form), ...splitViews(layout, form) }, files: {}, lyricScale: form.lyric_scale ?? 100, off: form.outlines_off ?? [] }
}

export function videoSummary(song: Song, form: ExportSettings, orientation: Orientation): string {
  const { size, layout, tone, views, files, lyricScale, off } = orientation === 'portrait' ? uprightDrawn(song, form) : landscapeDrawn(song, form)
  const background = selectedBackground(form, song)
  const boxed = boxEnabled(form, background !== 'solid')
  const boxLabel = layout ? tone === 'dark' ? '다크' : '라이트' : boxed ? `${BOX_TONES[tone]} 박스 ${form.box_opacity}%` : '박스 없음'
  const visualizer = visualizerLabel(views)
  const withLyrics = hasAlignedLyrics(song) && form.lyrics !== false
  const withVisualizer = visualizer !== '' && hasNotes(song)
  const outlined = subtitlesDrawOutlines({ layout, background, lyrics: withLyrics, box: boxed, views, files, off })
  return [
    size,
    layout && LAYOUT_NAMES[layout],
    BACKGROUNDS[background],
    (layout || withLyrics || withVisualizer) && boxLabel,
    (layout || withLyrics || withVisualizer || form.title_card) && screenThemeSummary(form, withVisualizer || outlined),
    withLyrics && lyricScale !== 100 && `가사 ${lyricScale}%`,
    withLyrics && form.ruby && song.has_ruby && '루비',
    withLyrics && form.countdown && '카운트다운',
    form.title_card && '곡 정보 카드',
    withVisualizer && (layout || boxed ? visualizer : `${visualizer}(${BOX_TONES[tone]} 바탕 ${form.box_opacity}%)`)
  ].filter(Boolean).join(' · ')
}
