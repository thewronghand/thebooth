import { Radio, Tooltip } from '@thewrong/ui'
import { useCallback, useId, useState, type ReactNode } from 'react'
import { Ban } from '@/components/icons'
import bars from '@/assets/visualizer/bars.webp'
import graph from '@/assets/visualizer/graph.webp'
import heat from '@/assets/visualizer/heat.webp'
import radar from '@/assets/visualizer/radar.webp'
import rhythm from '@/assets/visualizer/rhythm.webp'
import trail from '@/assets/visualizer/trail.webp'
import type { SquareView, WideView } from '@/lib/api'
import { SQUARE_VIEWS, VIEW_NAMES, WIDE_VIEWS } from './visualizer'

const FILL_LABEL_CLASS_NAME = 'w-full min-w-0 [&_[data-radio-content]]:flex-1 [&_[data-radio-label]]:flex-1 [&_[data-radio-label-text]]:block [&_[data-radio-label-text]]:w-full'
const THUMBNAILS: Record<Exclude<SquareView | WideView, 'off'>, string> = { graph, trail, radar, bars, heat, rhythm }

interface Props {
  label: string
  square: SquareView
  wide: WideView
  disabled: boolean
  onSquare: (view: SquareView) => void
  onWide: (view: WideView) => void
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

export function VisualizerPicker({ label, square, wide, disabled, onSquare, onWide }: Props) {
  const name = useId()
  return <fieldset className="@container min-w-0 space-y-2">
    <legend className="mb-2 font-medium">{label}</legend>
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-slate-500">왼쪽</legend>
      <Radio.Group className="grid grid-cols-2 gap-1.5">{SQUARE_VIEWS.map((view) => <ClippedNameTip key={view} name={VIEW_NAMES[view]}><Radio.Item name={`${name}-square`} value={view} checked={square === view} disabled={disabled} onChange={() => onSquare(view)} className={FILL_LABEL_CLASS_NAME}>
        <span className="flex w-full min-w-0 flex-col items-start gap-1">
          {view === 'off' ? <span aria-hidden="true" className="flex size-12 items-center justify-center rounded border border-dashed border-slate-300 text-slate-400"><Ban size={18} /></span> : <img src={THUMBNAILS[view]} alt="" className="size-12 rounded object-cover" />}
          <ViewName view={view} />
        </span>
      </Radio.Item></ClippedNameTip>)}</Radio.Group>
    </fieldset>
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-slate-500">아래</legend>
      <Radio.Group className="grid grid-cols-1 gap-1.5 @[26rem]:grid-cols-2">{WIDE_VIEWS.map((view) => <ClippedNameTip key={view} name={VIEW_NAMES[view]}><Radio.Item name={`${name}-wide`} value={view} checked={wide === view} disabled={disabled} onChange={() => onWide(view)} className={`h-full [&>span]:h-full ${FILL_LABEL_CLASS_NAME}`}>
        <span className="flex w-full min-w-0 flex-col gap-1">
          <ViewName view={view} />
          {view !== 'off' && <img src={THUMBNAILS[view]} alt="" className="h-9 w-full max-w-44 rounded object-cover" />}
        </span>
      </Radio.Item></ClippedNameTip>)}</Radio.Group>
    </fieldset>
  </fieldset>
}
