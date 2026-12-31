import type { MonitorSong, MonitorSource } from '@/features/editor/Monitor'
import type { MonitorSettings } from '@/features/editor/monitorSettings'
import { isUpright } from '@/features/editor/uprightLayout'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import type { PracticeMedia } from '@/features/practice/file/practiceFields'
import type { PracticePortrait, PracticeVisualizer } from '@/features/practice/file/practiceScreen'
import { MEDIA_SLOTS } from '@/features/editor/slotMedia'
import type { MediaSlot, SceneLayout } from '@/lib/api'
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

function slotUrls(files: PracticePortrait['media']) {
  return MEDIA_SLOTS.flatMap((slot) => {
    const media = files[slot]
    return media ? [{ slot, kind: media.kind, url: blobUrl(media) }] : []
  })
}

export function practiceView({ projectId, title, artist, notes, resolution, layout, subtitles, themeSubtitles, portrait, background, visualizer, fonts, theme, dots }: PracticeFile): PracticeView {
  const url = background.kind === 'solid' ? '' : blobUrl(background)
  const files = slotUrls(portrait?.media ?? {})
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
      previewSubtitles: async (_, { visualizer_style: style, layout: wanted }) => stood && isUpright(wanted) ? { ass: stood.subtitles[style] ?? null, layout: stood.layout } : { ass: themeSubtitles[style] ?? (subtitles === null ? null : recolorSubtitles(subtitles, style)), layout },
      previewVideoUrl: () => url,
      previewBackgroundUrl: () => url,
      slotMediaUrl: (_, slot: MediaSlot) => files.find((file) => file.slot === slot)?.url ?? '',
      getVisualizerScene: async (_, { layout: wanted }) => {
        const drawn = stood && isUpright(wanted) ? stood.visualizer : visualizer
        if (!drawn) throw new Error('비주얼라이저가 없는 곡입니다.')
        return drawn.scene
      }
    },
    song: {
      id: projectId, title, artist,
      slot_media: Object.fromEntries(files.map(({ slot, kind }) => [slot, { filename: slot, original_name: slot, kind }])),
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
