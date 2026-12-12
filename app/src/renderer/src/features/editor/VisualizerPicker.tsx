import { Radio } from '@thewrong/ui'
import { Ban } from 'lucide-react'
import { useId } from 'react'
import bars from '@/assets/visualizer/bars.webp'
import graph from '@/assets/visualizer/graph.webp'
import heat from '@/assets/visualizer/heat.webp'
import radar from '@/assets/visualizer/radar.webp'
import rhythm from '@/assets/visualizer/rhythm.webp'
import trail from '@/assets/visualizer/trail.webp'
import type { SquareView, WideView } from '@/lib/api'
import { SQUARE_VIEWS, VIEW_NAMES, WIDE_VIEWS } from './visualizer'

const THUMBNAILS: Record<Exclude<SquareView | WideView, 'off'>, string> = { graph, trail, radar, bars, heat, rhythm }

interface Props {
  label: string
  square: SquareView
  wide: WideView
  disabled: boolean
  onSquare: (view: SquareView) => void
  onWide: (view: WideView) => void
}

export function VisualizerPicker({ label, square, wide, disabled, onSquare, onWide }: Props) {
  const name = useId()
  return <fieldset aria-label={label} className="min-w-0 space-y-2">
    <legend className="mb-2 font-medium">{label}</legend>
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-slate-500">네모 칸</legend>
      <Radio.Group className="grid grid-cols-2 gap-1.5">{SQUARE_VIEWS.map((view) => <Radio.Item key={view} name={`${name}-square`} value={view} checked={square === view} disabled={disabled} onChange={() => onSquare(view)} className="min-w-0">
        <span className="flex min-w-0 flex-col items-start gap-1 whitespace-normal">
          {view === 'off' ? <span aria-hidden="true" className="flex size-12 items-center justify-center rounded border border-dashed border-slate-300 text-slate-400"><Ban size={18} /></span> : <img src={THUMBNAILS[view]} alt="" className="size-12 rounded object-cover" />}
          <span className="text-xs">{VIEW_NAMES[view]}</span>
        </span>
      </Radio.Item>)}</Radio.Group>
    </fieldset>
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-slate-500">길쭉한 칸</legend>
      <Radio.Group className="space-y-1.5">{WIDE_VIEWS.map((view) => <Radio.Item key={view} name={`${name}-wide`} value={view} checked={wide === view} disabled={disabled} onChange={() => onWide(view)} className="w-full">
        <span className="flex min-w-0 flex-col gap-1 whitespace-normal">
          <span className="text-xs">{VIEW_NAMES[view]}</span>
          {view !== 'off' && <img src={THUMBNAILS[view]} alt="" className="h-9 w-44 rounded object-cover" />}
        </span>
      </Radio.Item>)}</Radio.Group>
    </fieldset>
  </fieldset>
}
