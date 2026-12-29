import { useMemo, useRef, useState, type RefObject } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type AnyLayout, type Api, type BoxTone, type LyricWord, type ScreenTheme, type SquareView, type VideoBackground, type VisualizerScene, type WideView } from '@/lib/api'
import type { PlaybackClock } from '@/features/editor/mixerEngine'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import { loadVisualizerFonts } from './fonts'
import { sourceQuery } from '../visualizer'
import { livePainters, lookOf, type SplitViews } from './live'
import type { Look } from './look'
import { stageSize } from './scene'
import { paintFrame, type FadeLayer } from './slot'

const LOAD_FAILED = '비주얼라이저 미리보기를 불러오지 못했습니다.'

interface Props {
  api: Pick<Api, 'getVisualizerScene' | 'getFont'>
  songId: string
  square: SquareView
  wide: WideView
  split?: SplitViews
  layout?: AnyLayout
  shownLayout?: AnyLayout
  boxTone?: BoxTone
  background?: VideoBackground
  semitones: number
  opacity: number
  theme?: ScreenTheme
  dots?: boolean
  revision: string
  words?: string
  audio: RefObject<PlaybackClock | null>
  drawRef: RefObject<(() => void) | null>
}

export function LiveVisualizer({ api, songId, square, wide, split, layout, shownLayout, boxTone, background, semitones, opacity, theme, dots, revision, words, audio, drawRef }: Props) {
  const style = useVisualizerStyle(theme)
  const canvas = useRef<HTMLCanvasElement>(null)
  const fade = useRef<FadeLayer | null>(null)
  const query = JSON.stringify({ square_view: square, wide_view: wide, second_view: split?.second, third_view: split?.third, fourth_view: split?.fourth, fifth_view: split?.fifth, sixth_view: split?.sixth, ...sourceQuery(split?.sources ?? {}), layout, box_tone: boxTone, background })
  const wanted = `${songId}\n${revision}\n${query}`
  const [loaded, setLoaded] = useState<{ wanted: string; data: VisualizerScene | null; failure: string | null } | null>(null)
  const current = loaded?.wanted === wanted ? loaded : null
  const data = current?.data ?? null
  const matched = data !== null && data.layout?.name === shownLayout

  useAbortableEffect((signal) => {
    const body = JSON.parse(query) as Parameters<Api['getVisualizerScene']>[1]
    Promise.all([api.getVisualizerScene(songId, body, signal), loadVisualizerFonts(api).catch(() => undefined)])
      .then(([scene]) => { if (!signal.aborted) setLoaded({ wanted, data: scene, failure: null }) })
      .catch((error: unknown) => { if (!signal.aborted) setLoaded({ wanted, data: null, failure: errorMessage(error, LOAD_FAILED) }) })
  }, [api, songId, query, wanted])

  const painters = useMemo(() => data ? livePainters(words === undefined ? data : { ...data, words: JSON.parse(words) as LyricWord[] }, square, wide, semitones, style, { ...split, dots }) : [], [data, words, square, wide, semitones, style, split, dots])
  const look = useMemo<Look | null>(() => data ? lookOf(data, opacity, style) : null, [data, opacity, style])

  function layer(width: number, height: number): FadeLayer | null {
    const existing = fade.current
    if (existing && existing.image instanceof OffscreenCanvas && existing.image.width >= width && existing.image.height >= height) return existing
    const image = new OffscreenCanvas(width, height)
    const context = image.getContext('2d')
    fade.current = context ? { context, image } : null
    return fade.current
  }

  function draw(): void {
    const element = canvas.current; const clock = audio.current
    if (!element || !clock) return
    const context = element.getContext('2d')
    if (!context) return
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, element.width, element.height)
    if (!look || !matched || painters.length === 0) return
    const scale = element.width / stageSize(shownLayout)[0]
    context.setTransform(scale, 0, 0, scale, 0, 0)
    paintFrame(context, painters, look, clock.currentTime, scale, layer)
  }

  const latestDraw = useLatestRef(draw)
  useAbortableEffect((signal) => {
    drawRef.current = () => latestDraw.current()
    signal.addEventListener('abort', () => { drawRef.current = null })
  }, [drawRef, latestDraw])
  useApplyEffect(() => { latestDraw.current() }, [latestDraw, painters, look, matched])
  useAbortableEffect((signal) => {
    const element = canvas.current
    if (!element) return
    const resize = () => {
      const rect = element.getBoundingClientRect(); const ratio = window.devicePixelRatio || 1
      const width = Math.max(1, Math.round(rect.width * ratio)); const height = Math.max(1, Math.round(rect.height * ratio))
      if (element.width !== width || element.height !== height) { element.width = width; element.height = height }
      latestDraw.current()
    }
    let ratio: MediaQueryList | null = null
    const watchRatio = () => {
      ratio?.removeEventListener('change', ratioChanged)
      ratio = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
      ratio.addEventListener('change', ratioChanged)
    }
    const ratioChanged = () => { resize(); watchRatio() }
    resize()
    watchRatio()
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    signal.addEventListener('abort', () => { observer.disconnect(); ratio?.removeEventListener('change', ratioChanged) })
  }, [latestDraw])

  return <>
    <canvas ref={canvas} data-testid="editor-monitor-visualizer" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
    {current?.failure && <p role="status" className="ui-scrollbar absolute left-1 right-1 top-1 max-h-[40%] overflow-y-auto break-words rounded bg-black/80 p-1 text-xs">{current.failure}</p>}
  </>
}
