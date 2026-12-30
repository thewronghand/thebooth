import type { MonitorSong, MonitorSource } from '@/features/editor/Monitor'
import type { MonitorSettings } from '@/features/editor/monitorSettings'
import { isUpright } from '@/features/editor/uprightLayout'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import type { PracticeVisualizer } from '@/features/practice/file/practiceScreen'
import type { SceneLayout } from '@/lib/api'
import { phoneFonts } from './bundled'
import { recolorSubtitles } from './subtitleColors'

export interface PracticeView { source: MonitorSource; song: MonitorSong; settings: MonitorSettings; upright: { settings: MonitorSettings; canvas: SceneLayout['canvas'] } | null; release: () => void }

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
    outlinesOff: visualizer?.outlinesOff
  }
}

export function practiceView({ projectId, title, artist, notes, resolution, layout, subtitles, themeSubtitles, portrait, background, visualizer, fonts, theme, dots }: PracticeFile): PracticeView {
  const url = background.kind === 'solid' ? '' : URL.createObjectURL(new Blob([background.data], { type: background.type }))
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
      previewSubtitles: async (_, { visualizer_style: style, layout: wanted }) => portrait && isUpright(wanted) ? { ass: portrait.subtitles[style] ?? null, layout: portrait.layout } : { ass: themeSubtitles[style] ?? (subtitles === null ? null : recolorSubtitles(subtitles, style)), layout },
      previewVideoUrl: () => url,
      previewBackgroundUrl: () => url,
      getVisualizerScene: async (_, { layout: wanted }) => {
        const drawn = portrait && isUpright(wanted) ? portrait.visualizer : visualizer
        if (!drawn) throw new Error('비주얼라이저가 없는 곡입니다.')
        return drawn.scene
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
      ...shared,
      ...drawnViews(visualizer),
      layout: layout?.name
    },
    upright: portrait ? { settings: { ...shared, ...drawnViews(portrait.visualizer), layout: portrait.layout.name }, canvas: portrait.layout.canvas } : null,
    release: () => { if (url) URL.revokeObjectURL(url) }
  }
}
