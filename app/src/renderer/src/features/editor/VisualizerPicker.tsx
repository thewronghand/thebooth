import { Radio, SegmentedControl, Tooltip } from '@thewrong/ui'
import { useCallback, useId, useState, type ReactNode } from 'react'
import { LockTip } from '@/components/LockTip'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import type { AnyLayout, ScreenTheme, SlotName, SoundSource, SquareView, WideView } from '@/lib/api'
import { SquareViewPicker } from './SquareViewPicker'
import { SOURCE_NAMES, VIEW_NAMES, WIDE_VIEWS, drawsDots, drawsSound, type SlotSources, type VisualizerSlots } from './visualizer'
import { thumbnailOf } from './visualizerThumbnails'

const FILL_LABEL_CLASS_NAME = 'w-full min-w-0 [&_[data-radio-content]]:flex-1 [&_[data-radio-label]]:flex-1 [&_[data-radio-label-text]]:block [&_[data-radio-label-text]]:w-full'

type NamedSlot = readonly [slot: SlotName, name: string]

const SLOT_NAMES: Record<AnyLayout | 'full', { squares: readonly NamedSlot[]; wide: string }> = {
  full: { squares: [['square', '왼쪽']], wide: '아래' },
  tall: { squares: [['square', '오른쪽 위'], ['second', '오른쪽 아래']], wide: '가사 아래' },
  sheet: { squares: [['square', '오른쪽'], ['second', '왼쪽 아래']], wide: '가운데 아래' },
  collage: { squares: [['square', '오른쪽 위'], ['second', '오른쪽 아래'], ['third', '왼쪽 가운데'], ['fourth', '왼쪽 아래']], wide: '가사 아래' },
  strip: { squares: [['third', '맨 아래 첫째'], ['fourth', '맨 아래 둘째'], ['second', '맨 아래 셋째'], ['square', '맨 아래 넷째']], wide: '맨 위' },
  gauge: { squares: [['third', '위 가운데'], ['fourth', '위 오른쪽'], ['second', '아래 왼쪽'], ['fifth', '아래 가운데'], ['square', '아래 오른쪽']], wide: '위 왼쪽' },
  scene: { squares: [['square', '오른쪽 위'], ['third', '오른쪽 아래 첫째'], ['fourth', '오른쪽 아래 둘째']], wide: '오른쪽 가운데' },
  panel: { squares: [['square', '맨 위 왼쪽'], ['third', '가운데 왼쪽'], ['second', '가운데 오른쪽'], ['fourth', '맨 아래 왼쪽'], ['fifth', '맨 아래 가운데'], ['sixth', '맨 아래 오른쪽']], wide: '가사 아래' }
}
const SMALL_SLOTS: ReadonlySet<SlotName> = new Set<SlotName>(['third', 'fourth', 'fifth', 'sixth'])

interface Props {
  label: string
  slots: VisualizerSlots
  sources?: SlotSources
  layout?: AnyLayout
  theme?: ScreenTheme
  dots?: boolean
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

function ViewName({ view }: { view: WideView }) {
  return <span data-view-name="" className="block w-full min-w-0 truncate text-xs">{VIEW_NAMES[view]}</span>
}

export function VisualizerPicker({ label, slots, sources = {}, layout, theme, dots, disabled, onChange, onSourcesChange }: Props) {
  const name = useId()
  const style = useVisualizerStyle(theme)
  const look = { style, dots: drawsDots(style, dots) }
  const names = SLOT_NAMES[layout ?? 'full']
  const squareSlot = ([slot, place]: NamedSlot) => <fieldset key={slot} className="min-w-0">
    <legend className="mb-1 text-xs text-slate-500">{place}</legend>
    {onSourcesChange && <SourceSwitch place={place} view={slots[slot]} source={sources[slot]} disabled={disabled} onChange={(source) => onSourcesChange({ ...sources, [slot]: source })} />}
    <SquareViewPicker place={place} view={slots[slot] ?? 'off'} small={SMALL_SLOTS.has(slot)} look={look} disabled={disabled} onChange={(view) => onChange({ ...slots, [slot]: view })} />
  </fieldset>
  return <fieldset className="@container min-w-0 space-y-2">
    <legend className="mb-2 font-medium">{label}</legend>
    {names.squares.map(squareSlot)}
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-slate-500">{names.wide}</legend>
      <Radio.Group className="grid grid-cols-1 gap-1.5 @[26rem]:grid-cols-2">{WIDE_VIEWS.map((view) => <ClippedNameTip key={view} name={VIEW_NAMES[view]}><Radio.Item name={`${name}-wide`} value={view} checked={slots.wide === view} disabled={disabled} onChange={() => onChange({ ...slots, wide: view })} className={`h-full [&>span]:h-full ${FILL_LABEL_CLASS_NAME}`}>
        <span className="flex w-full min-w-0 flex-col gap-1">
          <ViewName view={view} />
          {view !== 'off' && <img src={thumbnailOf(view, look)} alt="" className="h-9 w-full max-w-44 rounded object-cover" />}
        </span>
      </Radio.Item></ClippedNameTip>)}</Radio.Group>
    </fieldset>
  </fieldset>
}
