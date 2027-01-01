import type { MonitorSong, MonitorSource } from '@/features/editor/Monitor'
import type { MonitorSettings } from '@/features/editor/monitorSettings'
import { isUpright } from '@/features/editor/uprightLayout'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import type { PracticeMedia } from '@/features/practice/file/practiceFields'
import type { PracticePortrait, PracticeVisualizer, ThemeSubtitles } from '@/features/practice/file/practiceScreen'
import { MEDIA_SLOTS, type SlotFiles } from '@/features/editor/slotMedia'
import type { MediaScreen, SceneLayout, VisualizerStyle } from '@/lib/api'
import { phoneFonts } from './bundled'
import { recolorSubtitles } from './subtitleColors'

export interface PracticeView { source: MonitorSource; song: MonitorSong; settings: MonitorSettings; upright: { settings: MonitorSettings; canvas: SceneLayout['canvas'] } | null; release: () => void }

const blobUrl = ({ data, type }: PracticeMedia): string => URL.createObjectURL(new Blob([data], { type }))

function drawnViews(visualizer: PracticeVisualizer | null) {
  return {
    boxOpacity: visualizer?.opacity ?? 0,
    squareView: visualizer?.square ?? 'off',
    wideView: visualizer?.wide ?? 'off',
    secondView: visualizer?.second ?? 'off',
    thirdView: visualizer?.third,
    fourthView: visualizer?.fourth,
    fifthView: visualizer?.fifth,
    sixthView: visualizer?.sixth,
    sources: visualizer?.sources,
    trackerColors: visualizer?.trackerColors,
    outlinesOff: visualizer?.outlinesOff
  }
}

function slotUrls(screen: MediaScreen, files: PracticePortrait['media'] = {}) {
  return MEDIA_SLOTS.flatMap((slot) => {
    const media = files[slot]
    return media ? [{ slot, kind: media.kind, filename: `${screen}-${slot}`, url: blobUrl(media) }] : []
  })
}

function slotRecords(files: ReturnType<typeof slotUrls>): SlotFiles {
  return Object.fromEntries(files.map(({ slot, kind, filename }) => [slot, { filename, original_name: slot, kind }]))
}

function subtitlesIn(style: VisualizerStyle, own: ThemeSubtitles, plain: string | null = null): string | null {
  return own[style] ?? (plain === null ? null : recolorSubtitles(plain, style))
}

export function practiceView({ projectId, title, artist, notes, resolution, layout, subtitles, themeSubtitles, portrait, background, visualizer, backdrops, fonts, theme, dots }: PracticeFile): PracticeView {
  const url = background.kind === 'solid' ? '' : blobUrl(background)
  const [upright, landscape] = [slotUrls('portrait', portrait?.media), slotUrls('landscape', backdrops)]
  const files = [...upright, ...landscape]
  const stood = portrait && { layout: portrait.layout, subtitles: portrait.subtitles, visualizer: portrait.visualizer }
  const shared = {
    background: background.kind === 'video' ? 'source' as const : background.kind,
    resolution,
    box: false,
    boxTone: 'dark' as const,
    screenTheme: theme,
    screenDots: dots
  }
  return {
    source: {
      ...phoneFonts(fonts),
      previewSubtitles: async (_, { visualizer_style: style, layout: wanted }) => stood && isUpright(wanted) ? { ass: subtitlesIn(style, stood.subtitles, stood.subtitles.smooth), layout: stood.layout } : { ass: subtitlesIn(style, themeSubtitles, subtitles), layout },
      previewVideoUrl: () => url,
      previewBackgroundUrl: () => url,
      slotMediaUrl: (_, _slot, filename) => files.find((file) => file.filename === filename)?.url ?? '',
      getVisualizerScene: async (_, { layout: wanted }) => {
        const drawn = stood && isUpright(wanted) ? stood.visualizer : visualizer
        if (!drawn) throw new Error('비주얼라이저가 없는 곡입니다.')
        return drawn.scene
      }
    },
    song: {
      id: projectId, title, artist,
      slot_media: slotRecords(upright),
      landscape_media: slotRecords(landscape),
      has_lyrics: subtitles !== null,
      preview_video: background.kind === 'video' ? 'ready' : 'none',
      note_count: notes.length,
      status: { alignment: subtitles === null ? 'none' : 'ready', notes: notes.length ? 'ready' : 'none' }
    },
    settings: {
      ...shared,
      ...drawnViews(visualizer),
      layout: layout?.name
    },
    upright: stood ? { settings: { ...shared, ...drawnViews(stood.visualizer), layout: stood.layout.name }, canvas: stood.layout.canvas } : null,
    release: () => { for (const made of [url, ...files.map((file) => file.url)]) if (made) URL.revokeObjectURL(made) }
  }
}
