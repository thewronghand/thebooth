import { Radio, SegmentedControl, Tooltip } from '@thewrong/ui'
import { useCallback, useId, useState, type ReactNode } from 'react'
import { Ban } from '@/components/icons'
import bars from '@/assets/visualizer/bars.webp'
import graph from '@/assets/visualizer/graph.webp'
import heat from '@/assets/visualizer/heat.webp'
import radar from '@/assets/visualizer/radar.webp'
import rhythm from '@/assets/visualizer/rhythm.webp'
import trail from '@/assets/visualizer/trail.webp'
import ring from '@/assets/visualizer/ring.webp'
import spectrum from '@/assets/visualizer/spectrum.webp'
import ridge from '@/assets/visualizer/ridge.webp'
import wave from '@/assets/visualizer/wave.webp'
import barsDots from '@/assets/visualizer/bars-dots.webp'
import graphDots from '@/assets/visualizer/graph-dots.webp'
import heatDots from '@/assets/visualizer/heat-dots.webp'
import radarDots from '@/assets/visualizer/radar-dots.webp'
import rhythmDots from '@/assets/visualizer/rhythm-dots.webp'
import trailDots from '@/assets/visualizer/trail-dots.webp'
import ringDots from '@/assets/visualizer/ring-dots.webp'
import spectrumDots from '@/assets/visualizer/spectrum-dots.webp'
import ridgeDots from '@/assets/visualizer/ridge-dots.webp'
import waveDots from '@/assets/visualizer/wave-dots.webp'
import barsRpg from '@/assets/visualizer/bars-rpg.webp'
import graphRpg from '@/assets/visualizer/graph-rpg.webp'
import heatRpg from '@/assets/visualizer/heat-rpg.webp'
import radarRpg from '@/assets/visualizer/radar-rpg.webp'
import rhythmRpg from '@/assets/visualizer/rhythm-rpg.webp'
import trailRpg from '@/assets/visualizer/trail-rpg.webp'
import ringRpg from '@/assets/visualizer/ring-rpg.webp'
import spectrumRpg from '@/assets/visualizer/spectrum-rpg.webp'
import ridgeRpg from '@/assets/visualizer/ridge-rpg.webp'
import waveRpg from '@/assets/visualizer/wave-rpg.webp'
import { LockTip } from '@/components/LockTip'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import type { LayoutChoice, SlotName, SoundSource, SquareView, VisualizerStyle, WideView } from '@/lib/api'
import { SMALL_VIEWS, SOURCE_NAMES, SQUARE_VIEWS, VIEW_NAMES, WIDE_VIEWS, drawsSound, type SlotSources, type VisualizerSlots } from './visualizer'

const FILL_LABEL_CLASS_NAME = 'w-full min-w-0 [&_[data-radio-content]]:flex-1 [&_[data-radio-label]]:flex-1 [&_[data-radio-label-text]]:block [&_[data-radio-label-text]]:w-full'
const THUMBNAILS: Record<VisualizerStyle, Record<Exclude<SquareView | WideView, 'off'>, string>> = {
  smooth: { graph, trail, radar, bars, heat, rhythm, ring, spectrum, ridge, wave },
  dots: { graph: graphDots, trail: trailDots, radar: radarDots, bars: barsDots, heat: heatDots, rhythm: rhythmDots, ring: ringDots, spectrum: spectrumDots, ridge: ridgeDots, wave: waveDots },
  rpg: { graph: graphRpg, trail: trailRpg, radar: radarRpg, bars: barsRpg, heat: heatRpg, rhythm: rhythmRpg, ring: ringRpg, spectrum: spectrumRpg, ridge: ridgeRpg, wave: waveRpg }
}

type NamedSlot = readonly [slot: SlotName, name: string]

const SLOT_NAMES: Record<LayoutChoice | 'full', { squares: readonly NamedSlot[]; wide: string }> = {
  full: { squares: [['square', '왼쪽']], wide: '아래' },
  tall: { squares: [['square', '오른쪽 위'], ['second', '오른쪽 아래']], wide: '가사 아래' },
  sheet: { squares: [['square', '오른쪽'], ['second', '왼쪽 아래']], wide: '가운데 아래' },
  collage: { squares: [['square', '오른쪽 위'], ['second', '오른쪽 아래'], ['third', '왼쪽 가운데'], ['fourth', '왼쪽 아래']], wide: '가사 아래' },
  strip: { squares: [['third', '맨 아래 첫째'], ['fourth', '맨 아래 둘째'], ['second', '맨 아래 셋째'], ['square', '맨 아래 넷째']], wide: '맨 위' }
}
const SLOT_VIEWS: Record<SlotName, readonly SquareView[]> = { square: SQUARE_VIEWS, second: SQUARE_VIEWS, third: SMALL_VIEWS, fourth: SMALL_VIEWS }

interface Props {
  label: string
  slots: VisualizerSlots
  sources?: SlotSources
  layout?: LayoutChoice
  disabled: boolean
  onChange: (slots: VisualizerSlots) => void
  onSourcesChange?: (sources: SlotSources) => void
}

const SOURCES: readonly SoundSource[] = ['vocals', 'mr', 'both']
const SOURCE_LOCK = '소리를 그리는 비주얼라이저에서 고를 수 있습니다.'

function SourceSwitch({ place, view, source = 'both', disabled, onChange }: { place: string; view: SquareView | undefined; source?: SoundSource; disabled: boolean; onChange: (source: SoundSource) => void }) {
  const lock = drawsSound(view) ? null : SOURCE_LOCK
  const locked = disabled || lock !== null
  return <div className="mb-1.5"><LockTip fill reason={disabled ? null : lock}><SegmentedControl aria-label={`${place} 칸이 따라갈 소리`} className="h-8 w-full [&_label>span]:py-0 [&_label:has(:disabled)]:opacity-40" value={source} onValueChange={onChange} options={SOURCES.map((value) => ({ value, label: SOURCE_NAMES[value], disabled: locked }))} /></LockTip></div>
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

export function VisualizerPicker({ label, slots, sources = {}, layout, disabled, onChange, onSourcesChange }: Props) {
  const name = useId()
  const thumbnails = THUMBNAILS[useVisualizerStyle()]
  const names = SLOT_NAMES[layout ?? 'full']
  const squareSlot = ([slot, place]: NamedSlot) => <fieldset key={slot} className="min-w-0">
    <legend className="mb-1 text-xs text-slate-500">{place}</legend>
    {onSourcesChange && <SourceSwitch place={place} view={slots[slot]} source={sources[slot]} disabled={disabled} onChange={(source) => onSourcesChange({ ...sources, [slot]: source })} />}
    <Radio.Group className="grid grid-cols-2 gap-1.5">{SLOT_VIEWS[slot].map((view) => <ClippedNameTip key={view} name={VIEW_NAMES[view]}><Radio.Item name={`${name}-${slot}`} value={view} checked={(slots[slot] ?? 'off') === view} disabled={disabled} onChange={() => onChange({ ...slots, [slot]: view })} className={FILL_LABEL_CLASS_NAME}>
      <span className="flex w-full min-w-0 flex-col items-start gap-1">
        {view === 'off' ? <span aria-hidden="true" className="flex size-12 items-center justify-center rounded border border-dashed border-slate-300 text-slate-400"><Ban size={18} /></span> : <img src={thumbnails[view]} alt="" className="size-12 rounded object-cover" />}
        <ViewName view={view} />
      </span>
    </Radio.Item></ClippedNameTip>)}</Radio.Group>
  </fieldset>
  return <fieldset className="@container min-w-0 space-y-2">
    <legend className="mb-2 font-medium">{label}</legend>
    {names.squares.map(squareSlot)}
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-slate-500">{names.wide}</legend>
      <Radio.Group className="grid grid-cols-1 gap-1.5 @[26rem]:grid-cols-2">{WIDE_VIEWS.map((view) => <ClippedNameTip key={view} name={VIEW_NAMES[view]}><Radio.Item name={`${name}-wide`} value={view} checked={slots.wide === view} disabled={disabled} onChange={() => onChange({ ...slots, wide: view })} className={`h-full [&>span]:h-full ${FILL_LABEL_CLASS_NAME}`}>
        <span className="flex w-full min-w-0 flex-col gap-1">
          <ViewName view={view} />
          {view !== 'off' && <img src={thumbnails[view]} alt="" className="h-9 w-full max-w-44 rounded object-cover" />}
        </span>
      </Radio.Item></ClippedNameTip>)}</Radio.Group>
    </fieldset>
  </fieldset>
}
