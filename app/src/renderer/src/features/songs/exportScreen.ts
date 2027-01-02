import { initialMonitorSettings, splitLayout, type MonitorSettings } from '@/features/editor/monitorSettings'
import { subtitlesDrawOutlines } from '@/features/editor/outlines'
import { uprightSettings } from '@/features/editor/portraitSettings'
import { screenFiles, withoutFilledViews, type SlotFiles } from '@/features/editor/slotMedia'
import { LAYOUT_NAMES, splitViews, visualizerLabel, visualizerSlots, type VisualizerSlots } from '@/features/editor/visualizer'
import { THEMES, currentLook } from '@/features/theme/theme'
import type { BoxTone, ExportSettings, Orientation, Song } from '@/lib/api'
import { boxEnabled, hasAlignedLyrics, hasNotes, selectedBackground } from './songLogic'

function withoutNulls<Values extends object>(values: Values): { [Key in keyof Values]?: NonNullable<Values[Key]> } {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null)) as { [Key in keyof Values]?: NonNullable<Values[Key]> }
}

export function exportScreen(song: Song, form: ExportSettings, orientation: Orientation): MonitorSettings {
  const chosen = initialMonitorSettings({ ...song, export_defaults: { ...withoutNulls(form), background: selectedBackground(form, song) } })
  return { ...(orientation === 'portrait' ? uprightSettings(chosen) : chosen), lyrics: form.lyrics !== false }
}

const TONES: Record<BoxTone, string> = { dark: 'Dark', light: 'Light', auto: 'Auto' }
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

export interface SummaryRow { label: string; value: string }
export interface VideoSummary { size: string; theme: string; details: SummaryRow[] }

function rows(values: Record<string, string | false | null | undefined>): SummaryRow[] {
  return Object.entries(values).flatMap(([label, value]) => value ? [{ label, value }] : [])
}

export function videoSummary(song: Song, form: ExportSettings, orientation: Orientation): VideoSummary {
  const { size, layout, tone, views, files, lyricScale, off } = orientation === 'portrait' ? uprightDrawn(song, form) : landscapeDrawn(song, form)
  const background = selectedBackground(form, song)
  const boxed = boxEnabled(form, background !== 'solid')
  const withLyrics = hasAlignedLyrics(song) && form.lyrics !== false
  const visualizer = hasNotes(song) ? visualizerLabel(views) : ''
  const toned = Boolean(layout || visualizer || (withLyrics && boxed))
  const outlined = subtitlesDrawOutlines({ layout, background, lyrics: withLyrics, box: boxed, views, files, off })
  const themeName = form.screen_theme ?? currentLook().theme
  const lyrics = [lyricScale !== 100 && `${lyricScale}%`, form.ruby && song.has_ruby && '루비', form.countdown && '카운트다운'].filter(Boolean).join(', ')
  return {
    size,
    theme: [THEMES.find(({ value }) => value === themeName)?.label, toned && TONES[tone]].filter(Boolean).join(' '),
    details: rows({
      레이아웃: layout && LAYOUT_NAMES[layout],
      배경: BACKGROUNDS[background],
      박스: !layout && withLyrics && (boxed ? `${form.box_opacity}%` : '없음'),
      가사: withLyrics && lyrics,
      '곡 정보 카드': form.title_card && '켬',
      도트: (visualizer || outlined) && form.screen_dots != null && (form.screen_dots ? '켬' : '끔'),
      비주얼라이저: visualizer && (layout || boxed ? visualizer : `${visualizer} (바탕 ${form.box_opacity}%)`)
    })
  }
}
