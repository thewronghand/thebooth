import type { MonitorSong, MonitorSource } from '@/features/editor/Monitor'
import type { MonitorSettings } from '@/features/editor/monitorSettings'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import { phoneFonts } from './bundled'
import { recolorSubtitles } from './subtitleColors'

export interface PracticeView { source: MonitorSource; song: MonitorSong; settings: MonitorSettings; release: () => void }

export function practiceView({ projectId, title, artist, notes, resolution, layout, subtitles, themeSubtitles, background, visualizer, fonts, theme, dots }: PracticeFile): PracticeView {
  const url = background.kind === 'solid' ? '' : URL.createObjectURL(new Blob([background.data], { type: background.type }))
  return {
    source: {
      ...phoneFonts(fonts),
      previewSubtitles: async (_, { visualizer_style: style }) => ({ ass: themeSubtitles[style] ?? (subtitles === null ? null : recolorSubtitles(subtitles, style)), layout }),
      previewVideoUrl: () => url,
      previewBackgroundUrl: () => url,
      getVisualizerScene: async () => {
        if (!visualizer) throw new Error('비주얼라이저가 없는 곡입니다.')
        return visualizer.scene
      }
    },
    song: {
      id: projectId, title, artist,
      has_lyrics: subtitles !== null,
      preview_video: background.kind === 'video' ? 'ready' : 'none',
      note_count: notes.length,
      status: { alignment: subtitles === null ? 'none' : 'ready', notes: notes.length ? 'ready' : 'none' }
    },
    settings: {
      background: background.kind === 'video' ? 'source' : background.kind,
      resolution,
      box: false,
      boxOpacity: visualizer?.opacity ?? 0,
      boxTone: 'dark',
      squareView: visualizer?.square ?? 'off',
      wideView: visualizer?.wide ?? 'off',
      secondView: visualizer?.second ?? 'off',
      thirdView: visualizer?.third,
      fourthView: visualizer?.fourth,
      fifthView: visualizer?.fifth,
      sources: visualizer?.sources,
      layout: layout?.name,
      screenTheme: theme,
      screenDots: dots
    },
    release: () => { if (url) URL.revokeObjectURL(url) }
  }
}
