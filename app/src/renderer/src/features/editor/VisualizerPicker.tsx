import { Radio, Tooltip } from '@thewrong/ui'
import { useCallback, useId, useState, type ReactNode } from 'react'
import { Ban } from '@/components/icons'
import bars from '@/assets/visualizer/bars.webp'
import graph from '@/assets/visualizer/graph.webp'
import heat from '@/assets/visualizer/heat.webp'
import radar from '@/assets/visualizer/radar.webp'
import rhythm from '@/assets/visualizer/rhythm.webp'
import trail from '@/assets/visualizer/trail.webp'
import barsDots from '@/assets/visualizer/bars-dots.webp'
import graphDots from '@/assets/visualizer/graph-dots.webp'
import heatDots from '@/assets/visualizer/heat-dots.webp'
import radarDots from '@/assets/visualizer/radar-dots.webp'
import rhythmDots from '@/assets/visualizer/rhythm-dots.webp'
import trailDots from '@/assets/visualizer/trail-dots.webp'
import barsRpg from '@/assets/visualizer/bars-rpg.webp'
import graphRpg from '@/assets/visualizer/graph-rpg.webp'
import heatRpg from '@/assets/visualizer/heat-rpg.webp'
import radarRpg from '@/assets/visualizer/radar-rpg.webp'
import rhythmRpg from '@/assets/visualizer/rhythm-rpg.webp'
import trailRpg from '@/assets/visualizer/trail-rpg.webp'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import type { LayoutChoice, SquareView, VisualizerStyle, WideView } from '@/lib/api'
import { SQUARE_VIEWS, VIEW_NAMES, WIDE_VIEWS } from './visualizer'

const FILL_LABEL_CLASS_NAME = 'w-full min-w-0 [&_[data-radio-content]]:flex-1 [&_[data-radio-label]]:flex-1 [&_[data-radio-label-text]]:block [&_[data-radio-label-text]]:w-full'
const THUMBNAILS: Record<VisualizerStyle, Record<Exclude<SquareView | WideView, 'off'>, string>> = {
  smooth: { graph, trail, radar, bars, heat, rhythm },
  dots: { graph: graphDots, trail: trailDots, radar: radarDots, bars: barsDots, heat: heatDots, rhythm: rhythmDots },
  rpg: { graph: graphRpg, trail: trailRpg, radar: radarRpg, bars: barsRpg, heat: heatRpg, rhythm: rhythmRpg }
}

const SLOT_NAMES = {
  full: { square: '왼쪽', second: null, wide: '아래' },
  tall: { square: '오른쪽 위', second: '오른쪽 아래', wide: '가사 아래' },
  sheet: { square: '오른쪽', second: '왼쪽 아래', wide: '가운데 아래' },
  collage: { square: '오른쪽 위', second: '오른쪽 아래', wide: '가사 아래' },
  strip: { square: '오른쪽 아래', second: '왼쪽 아래', wide: '맨 위' }
} as const satisfies Record<LayoutChoice | 'full', { square: string; second: string | null; wide: string }>

interface Props {
  label: string
  square: SquareView
  wide: WideView
  second?: SquareView
  layout?: LayoutChoice
  disabled: boolean
  onSquare: (view: SquareView) => void
  onWide: (view: WideView) => void
  onSecond?: (view: SquareView) => void
}

function ClippedNameTip({ name, children }: { name: string; children: ReactNode }) {
  const [clipped, setClipped] = useState(false)
  const watch = useCallback((item: HTMLDivElement | null) => {
    const shown = item?.querySelector('[data-view-name]')
    if (!shown) return
    const observer = new ResizeObserver(() => setClipped(shown.scrollWidth > shown.clientWidth))
    observer.observe(shown)
    return () => observer.disconnect()
  }, [])
  return <div className="grid min-w-0"><Tooltip content={clipped ? name : null}><div ref={watch} className="grid w-full min-w-0">{children}</div></Tooltip></div>
}

function ViewName({ view }: { view: SquareView | WideView }) {
  return <span data-view-name="" className="block w-full min-w-0 truncate text-xs">{VIEW_NAMES[view]}</span>
}

export function VisualizerPicker({ label, square, wide, second = 'off', layout, disabled, onSquare, onWide, onSecond = () => {} }: Props) {
  const name = useId()
  const thumbnails = THUMBNAILS[useVisualizerStyle()]
  const names = SLOT_NAMES[layout ?? 'full']
  const squareSlot = (slot: 'square' | 'second', place: string, chosen: SquareView, onChange: (view: SquareView) => void) => <fieldset className="min-w-0">
    <legend className="mb-1 text-xs text-slate-500">{place}</legend>
    <Radio.Group className="grid grid-cols-2 gap-1.5">{SQUARE_VIEWS.map((view) => <ClippedNameTip key={view} name={VIEW_NAMES[view]}><Radio.Item name={`${name}-${slot}`} value={view} checked={chosen === view} disabled={disabled} onChange={() => onChange(view)} className={FILL_LABEL_CLASS_NAME}>
      <span className="flex w-full min-w-0 flex-col items-start gap-1">
        {view === 'off' ? <span aria-hidden="true" className="flex size-12 items-center justify-center rounded border border-dashed border-slate-300 text-slate-400"><Ban size={18} /></span> : <img src={thumbnails[view]} alt="" className="size-12 rounded object-cover" />}
        <ViewName view={view} />
      </span>
    </Radio.Item></ClippedNameTip>)}</Radio.Group>
  </fieldset>
  return <fieldset className="@container min-w-0 space-y-2">
    <legend className="mb-2 font-medium">{label}</legend>
    {squareSlot('square', names.square, square, onSquare)}
    {names.second && squareSlot('second', names.second, second, onSecond)}
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-slate-500">{names.wide}</legend>
      <Radio.Group className="grid grid-cols-1 gap-1.5 @[26rem]:grid-cols-2">{WIDE_VIEWS.map((view) => <ClippedNameTip key={view} name={VIEW_NAMES[view]}><Radio.Item name={`${name}-wide`} value={view} checked={wide === view} disabled={disabled} onChange={() => onWide(view)} className={`h-full [&>span]:h-full ${FILL_LABEL_CLASS_NAME}`}>
        <span className="flex w-full min-w-0 flex-col gap-1">
          <ViewName view={view} />
          {view !== 'off' && <img src={thumbnails[view]} alt="" className="h-9 w-full max-w-44 rounded object-cover" />}
        </span>
      </Radio.Item></ClippedNameTip>)}</Radio.Group>
    </fieldset>
  </fieldset>
}
