import { Radio, SegmentedControl, Tooltip } from '@thewrong/ui'
import { useCallback, useId, useRef, useState, type ReactNode } from 'react'
import { LockTip } from '@/components/LockTip'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import type { AnyLayout, ScreenTheme, SlotName, SoundSource, SquareView, WideView } from '@/lib/api'
import { SLOT_NAMES, type NamedSlot, type PickedSlot } from './slotNames'
import { SquareViewPicker } from './SquareViewPicker'
import type { SlotPick } from './useSlotPick'
import { SOURCE_NAMES, VIEW_NAMES, WIDE_VIEWS, drawsDots, drawsSound, type SlotSources, type VisualizerSlots } from './visualizer'
import { thumbnailOf } from './visualizerThumbnails'

const FILL_LABEL_CLASS_NAME = 'w-full min-w-0 [&_[data-radio-content]]:flex-1 [&_[data-radio-label]]:flex-1 [&_[data-radio-label-text]]:block [&_[data-radio-label-text]]:w-full'

const SMALL_SLOTS: ReadonlySet<SlotName> = new Set<SlotName>(['third', 'fourth', 'fifth', 'sixth'])

interface Props {
  label: string
  slots: VisualizerSlots
  sources?: SlotSources
  layout?: AnyLayout
  theme?: ScreenTheme
  dots?: boolean
  disabled: boolean
  pick: SlotPick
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

export function VisualizerPicker({ label, slots, sources = {}, layout, theme, dots, disabled, pick, onChange, onSourcesChange }: Props) {
  const sections = useRef<Partial<Record<PickedSlot, HTMLDivElement | null>>>({})
  const { open, target, reached } = pick
  useApplyEffect(() => {
    if (!target) return
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    sections.current[target.slot]?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
    reached()
  }, [target, reached])
  const section = (slot: PickedSlot, content: ReactNode) => <div key={slot} ref={(item) => { sections.current[slot] = item }} data-picked={slot === open || undefined} className="scroll-mt-2 rounded-lg p-2 data-picked:ring-2 data-picked:ring-brand-500 data-picked:ring-inset">{content}</div>
  const name = useId()
  const style = useVisualizerStyle(theme)
  const look = { style, dots: drawsDots(style, dots) }
  const names = SLOT_NAMES[layout ?? 'full']
  const squareSlot = ([slot, place]: NamedSlot) => section(slot, <fieldset className="min-w-0">
    <legend className="mb-1 text-xs text-slate-500">{place}</legend>
    {onSourcesChange && <SourceSwitch place={place} view={slots[slot]} source={sources[slot]} disabled={disabled} onChange={(source) => onSourcesChange({ ...sources, [slot]: source })} />}
    <SquareViewPicker place={place} view={slots[slot] ?? 'off'} small={SMALL_SLOTS.has(slot)} look={look} disabled={disabled} open={slot === open} onToggle={() => pick.toggle(slot)} onChange={(view) => onChange({ ...slots, [slot]: view })} />
  </fieldset>)
  return <fieldset className="@container min-w-0 space-y-2">
    <legend className="mb-2 font-medium">{label}</legend>
    {names.squares.map(squareSlot)}
    {section('wide', <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-slate-500">{names.wide}</legend>
      <Radio.Group className="grid grid-cols-1 gap-1.5 @[26rem]:grid-cols-2">{WIDE_VIEWS.map((view) => <ClippedNameTip key={view} name={VIEW_NAMES[view]}><Radio.Item name={`${name}-wide`} value={view} checked={slots.wide === view} disabled={disabled} onChange={() => onChange({ ...slots, wide: view })} className={`h-full [&>span]:h-full ${FILL_LABEL_CLASS_NAME}`}>
        <span className="flex w-full min-w-0 flex-col gap-1">
          <ViewName view={view} />
          {view !== 'off' && <img src={thumbnailOf(view, look)} alt="" className="h-9 w-full max-w-44 rounded object-cover" />}
        </span>
      </Radio.Item></ClippedNameTip>)}</Radio.Group>
    </fieldset>)}
  </fieldset>
}
