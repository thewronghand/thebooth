import { useCallback, useRef, useState } from 'react'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { ApiError, type Api, type Song, type SquareView, type TimingUpdate, type VisualizerStyle, type WideView } from '@/lib/api'
import { timeout } from '@/lib/scheduler'
import type { MonitorSettings } from './monitorSettings'
import { visualizerOn } from './visualizer'

const PREVIEW_DELAY_MS = 150

export interface SubtitleSource {
  previewSubtitles: (...request: Parameters<Api['previewSubtitles']>) => Promise<{ ass: string | null }>
}
export interface SubtitleSong extends Pick<Song, 'id' | 'title' | 'artist' | 'has_lyrics'> {
  status: Pick<Song['status'], 'alignment'>
}

interface Request {
  song: SubtitleSong
  settings: MonitorSettings
  views: { square: SquareView; wide: WideView }
  draft: TimingUpdate[]
  reloadKey: string | null
  toneRevision: number
}

export function useSubtitlePreview(api: SubtitleSource, { song, settings, views, draft, reloadKey, toneRevision }: Request) {
  const sequence = useRef(0)
  const applied = useRef(0)
  const epoch = useRef(0)
  const lastAss = useRef<string | null>(null)
  const rendererBroken = useRef(false)
  const timer = useRef<(() => void) | null>(null)
  const pending = useRef<Parameters<Api['previewSubtitles']>[1] | null>(null)
  const [preview, setPreview] = useState<{ ass: string | null; style: VisualizerStyle } | null>(null)
  const style = useVisualizerStyle()
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [rendererAttempt, setRendererAttempt] = useState(0)
  const input = JSON.stringify({ resolution: settings.resolution, box: settings.box, box_opacity: settings.boxOpacity, box_tone: settings.boxTone, background: settings.boxTone === 'auto' ? settings.background : undefined, ruby: settings.ruby, title_card: settings.titleCard, countdown: settings.countdown, square_view: views.square, wide_view: views.wide, visualizer_style: style, draft })
  const aligned = song.has_lyrics && song.status.alignment === 'ready'
  const previewable = aligned || Boolean(settings.titleCard) || visualizerOn(views)
  const previewDeps = { api, songId: song.id, title: song.title, artist: song.artist, previewable, aligned, input, reloadKey }
  const [seenPreviewDeps, setSeenPreviewDeps] = useState(previewDeps)
  if ((Object.keys(previewDeps) as (keyof typeof previewDeps)[]).some((name) => !Object.is(previewDeps[name], seenPreviewDeps[name]))) {
    setSeenPreviewDeps(previewDeps)
    if (!previewable) { setPreview(null); setPreviewError(null); setRenderError(null) }
  }

  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => {
      epoch.current += 1
      timer.current?.()
      timer.current = null
    })
  }, [api, song.id, previewable, aligned])
  useApplyEffect(() => {
    if (!previewable) {
      timer.current?.()
      timer.current = null; pending.current = null
      lastAss.current = null; rendererBroken.current = false
      return
    }
    pending.current = JSON.parse(input) as Parameters<Api['previewSubtitles']>[1]
    if (timer.current === null) {
      timer.current = timeout(() => {
        timer.current = null
        const current = pending.current
        if (!current) return
        const requestSequence = ++sequence.current; const requestEpoch = epoch.current
        void Promise.resolve().then(() => api.previewSubtitles(song.id, current)).then((result) => {
          if (requestEpoch !== epoch.current || requestSequence <= applied.current) return
          applied.current = requestSequence; lastAss.current = result.ass
          setPreview({ ass: result.ass, style: current.visualizer_style }); setPreviewError(null)
          if (rendererBroken.current) { rendererBroken.current = false; setRendererAttempt((value) => value + 1) }
          else setRenderError(null)
        }).catch((error: unknown) => {
          if (requestEpoch !== epoch.current || requestSequence <= applied.current) return
          applied.current = requestSequence
          const index = error instanceof ApiError && error.status === 400 ? error.problems.find((item) => item.level === 'error')?.index : undefined
          setPreviewError(index !== undefined && index >= 0 ? `${index + 1}번째 블록을 배치할 수 없습니다.${lastAss.current === null ? '' : ' 마지막 미리보기를 보여 줍니다.'}` : '자막 미리보기를 불러오지 못했습니다.')
        })
      }, PREVIEW_DELAY_MS)
    }
  }, [api, song.id, song.title, song.artist, previewable, aligned, input, reloadKey, toneRevision])

  const markBroken = useCallback(() => { rendererBroken.current = true; setRenderError('자막 미리보기를 표시하지 못했습니다.') }, [])
  const markReady = useCallback(() => { rendererBroken.current = false; setRenderError(null) }, [])
  return { preview, previewable, error: previewError ?? renderError, rendererAttempt, markBroken, markReady }
}
