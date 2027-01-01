import { useMemo, useRef, useState, type RefObject } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type AnyLayout, type Api, type BoxTone, type LayerBox, type LyricWord, type ScreenTheme, type SquareView, type VideoBackground, type VisualizerScene, type WideView } from '@/lib/api'
import type { PlaybackClock } from '@/features/editor/mixerEngine'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import { loadVisualizerFonts, type VisualizerFont } from './fonts'
import type { OutlinesOff } from '../outlines'
import type { PickedSlot } from '../slotNames'
import { isUpright } from '../uprightLayout'
import { sourceQuery } from '../visualizer'
import type { SceneArrival } from '../useSteadyPreview'
import { SlotSkeletons } from './SlotSkeletons'
import { hiddenBoxes, unpaintedSlots, waitingSlots } from './waitingSlots'
import type { SplitViews } from './live'
import { stageSize } from './scene'
import type { Views } from './slotMessages'
import { slotScenes } from './slotScenes'
import type { TrackerScreen } from './trackerTint'
import { useSlotPictures } from './useSlotPictures'

const LOAD_FAILED = '비주얼라이저 미리보기를 불러오지 못했습니다.'

export interface ShownScene { data: VisualizerScene; views: Views }
interface Loaded { wanted: string; songId: string; scenes: readonly ShownScene[]; fonts: readonly VisualizerFont[] | null; failure: string | null }

interface Props {
  api: Pick<Api, 'getVisualizerScene' | 'getFont'>
  songId: string
  square: SquareView
  wide: WideView
  split?: SplitViews
  layout?: AnyLayout
  shownLayout?: AnyLayout
  slots?: VisualizerScene['boxes']
  boxTone?: BoxTone
  background?: VideoBackground
  semitones: number
  opacity: number
  theme?: ScreenTheme
  dots?: boolean
  outlinesOff?: OutlinesOff
  revision: string
  words?: string
  trackers?: TrackerScreen
  audio: RefObject<PlaybackClock | null>
  drawRef: RefObject<(() => void) | null>
  redraw: () => void
  onArrival?: (arrival: SceneArrival) => void
  onShown?: (scene: ShownScene | null) => void
}

export function LiveVisualizer({ api, songId, square, wide, split, layout, shownLayout, slots, boxTone, background, semitones, opacity, theme, dots, outlinesOff, revision, words, trackers, audio, drawRef, redraw, onArrival, onShown }: Props) {
  const style = useVisualizerStyle(theme)
  const canvas = useRef<HTMLCanvasElement>(null)
  const query = JSON.stringify({ square_view: square, wide_view: wide, second_view: split?.second, third_view: split?.third, fourth_view: split?.fourth, fifth_view: split?.fifth, sixth_view: split?.sixth, ...sourceQuery(split?.sources ?? {}), layout, box_tone: boxTone, background })
  const wanted = `${songId}\n${revision}\n${query}`
  const chosen = JSON.stringify({ square, wide, split })
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const matches = ({ data: { layout: drawn } }: ShownScene) => drawn?.name === shownLayout && isUpright(drawn?.name) === isUpright(layout)
  const shown = loaded?.songId === songId ? loaded.scenes.find(matches) ?? null : null
  const latest = useLatestRef({ shown, onArrival, onShown })

  useAbortableEffect((signal) => {
    const body = JSON.parse(query) as Parameters<Api['getVisualizerScene']>[1]
    const arrive = (arrival: SceneArrival) => latest.current.onArrival?.(arrival)
    arrive(null)
    Promise.all([api.getVisualizerScene(songId, body, signal), loadVisualizerFonts(api).catch(() => null)])
      .then(([data, fonts]) => {
        if (signal.aborted) return
        const kept = latest.current.shown
        setLoaded({ wanted, songId, scenes: [{ data, views: JSON.parse(chosen) as Views }, ...(kept ? [kept] : [])], fonts, failure: null })
        arrive({ layout: data.layout?.name })
      })
      .catch((error: unknown) => {
        if (signal.aborted) return
        setLoaded({ wanted, songId, scenes: [], fonts: null, failure: errorMessage(error, LOAD_FAILED) })
        arrive('failed')
      })
  }, [api, songId, query, wanted, chosen, latest])
  useAbortableEffect((signal) => {
    latest.current.onShown?.(shown)
    signal.addEventListener('abort', () => latest.current.onShown?.(null))
  }, [shown, latest])

  const scenes = useMemo(() => {
    if (!shown) return null
    const { data, views } = shown
    return slotScenes(words === undefined ? data : { ...data, words: JSON.parse(words) as LyricWord[] }, views, { songId, semitones, style, dots, trackers })
  }, [shown, words, songId, semitones, style, dots, trackers])
  const look = useMemo(() => ({ opacity, style, outlinesOff }), [opacity, style, outlinesOff])
  const fonts = loaded?.fonts ?? null
  const pictures = useMemo(() => scenes && { scenes, look, fonts }, [scenes, look, fonts])
  const { pool, ready } = useSlotPictures(pictures, redraw)
  const failure = loaded?.wanted === wanted ? loaded.failure : null
  const placed = failure === null && layout === shownLayout ? slots : undefined
  const wantedViews = { ...split, square, wide }
  const drawnViews = shown && { ...shown.views.split, square: shown.views.square, wide: shown.views.wide, boxes: shown.data.boxes }
  const waiting = placed ? waitingSlots(wantedViews, drawnViews, { layout, places: placed, loading: loaded?.wanted !== wanted }) : []
  const hidden = JSON.stringify(placed && shown && waiting.length > 0 ? hiddenBoxes(waiting, shown.data.boxes, placed) : [])
  const unpainted = placed && drawnViews && scenes ? unpaintedSlots(wantedViews, drawnViews, { scenes, ready, waiting }) : []

  function draw(): void {
    const element = canvas.current; const clock = audio.current
    if (!element || !clock) return
    const context = element.getContext('2d')
    if (!context) return
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, element.width, element.height)
    const places = (JSON.parse(hidden) as LayerBox[]).map(String)
    const settled = (scenes ?? []).flatMap(({ slot, data }) => places.includes(String(data.boxes[slot])) ? [] : [slot])
    const seconds = (slot: PickedSlot) => slot === 'wide' ? 0 : trackers?.time(slot) ?? 0
    pool.draw(context, { slots: settled, moment: clock.currentTime, scale: element.width / stageSize(shownLayout)[0], seconds })
  }

  const latestDraw = useLatestRef(draw)
  const latestRedraw = useLatestRef(redraw)
  useAbortableEffect((signal) => {
    drawRef.current = () => latestDraw.current()
    signal.addEventListener('abort', () => { drawRef.current = null })
  }, [drawRef, latestDraw])
  useApplyEffect(() => { latestRedraw.current() }, [latestRedraw, pictures, hidden])
  useAbortableEffect((signal) => {
    const element = canvas.current
    if (!element) return
    const resize = () => {
      const rect = element.getBoundingClientRect(); const ratio = window.devicePixelRatio || 1
      const width = Math.max(1, Math.round(rect.width * ratio)); const height = Math.max(1, Math.round(rect.height * ratio))
      if (element.width !== width || element.height !== height) { element.width = width; element.height = height }
      latestRedraw.current()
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
  }, [latestRedraw])

  return <>
    {placed && <SlotSkeletons slots={placed} layout={layout} waiting={[...waiting, ...unpainted]} />}
    <canvas ref={canvas} data-testid="editor-monitor-visualizer" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
    {failure && <p role="status" className="ui-scrollbar absolute left-1 right-1 top-1 z-10 max-h-[40%] overflow-y-auto break-words rounded bg-black/80 p-1 text-xs">{failure}</p>}
  </>
}
