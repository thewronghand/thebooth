import { SegmentedControl } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { LockTip } from '@/components/LockTip'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import type { AnyLayout, ScreenTheme, SlotName, SoundSource, SquareView } from '@/lib/api'
import { PickSection } from './PickSection'
import { SLOT_NAMES, type NamedSlot, type PickedSlot } from './slotNames'
import type { AreaPick } from './useAreaPick'
import { ViewPicker } from './ViewPicker'
import { SOURCE_NAMES, WIDE_GROUPS, drawsDots, drawsSound, viewGroups, type SlotSources, type VisualizerSlots } from './visualizer'

const SMALL_SLOTS: ReadonlySet<SlotName> = new Set<SlotName>(['third', 'fourth', 'fifth', 'sixth'])

interface Props {
  label: string
  slots: VisualizerSlots
  sources?: SlotSources
  layout?: AnyLayout
  theme?: ScreenTheme
  dots?: boolean
  disabled: boolean
  viewsLocked?: boolean
  pick: AreaPick
  outline?: (slot: PickedSlot, place: string) => ReactNode
  onChange: (slots: VisualizerSlots) => void
  onSourcesChange?: (sources: SlotSources) => void
}

const SOURCES: readonly SoundSource[] = ['vocals', 'mr', 'both']
const SOURCE_LOCK = '소리를 그리는 비주얼라이저에서 고를 수 있습니다.'

function SourceSwitch({ place, view, source = 'both', disabled, onChange }: { place: string; view: SquareView | undefined; source?: SoundSource; disabled: boolean; onChange: (source: SoundSource) => void }) {
  const lock = drawsSound(view) ? null : SOURCE_LOCK
  const locked = disabled || lock !== null
  return <LockTip fill reason={disabled ? null : lock}><SegmentedControl aria-label={`${place} 칸이 따라갈 소리`} className="h-8 w-full [&_label>span]:py-0 [&_label:has(:disabled)]:opacity-40" value={source} onValueChange={onChange} options={SOURCES.map((value) => ({ value, label: SOURCE_NAMES[value], disabled: locked }))} /></LockTip>
}

function sourceNote(view: SquareView | undefined, source: SoundSource = 'both'): string | null {
  return source !== 'both' && drawsSound(view) ? SOURCE_NAMES[source] : null
}

export function VisualizerPicker({ label, slots, sources = {}, layout, theme, dots, disabled, viewsLocked = false, pick, outline, onChange, onSourcesChange }: Props) {
  const style = useVisualizerStyle(theme)
  const look = { style, dots: drawsDots(style, dots) }
  const names = SLOT_NAMES[layout ?? 'full']
  const control = (slot: PickedSlot, place: string) => ({ place, look, disabled, viewsLocked, open: slot === pick.opened, onOpen: () => pick.open(slot), onClose: pick.close })
  const section = (slot: PickedSlot, place: string, content: ReactNode) => <PickSection key={slot} area={slot} pick={pick}><fieldset className="min-w-0">
    <legend className="mb-1 text-xs text-slate-500">{place}</legend>
    {content}
  </fieldset></PickSection>
  const squareSlot = ([slot, place]: NamedSlot) => section(slot, place, <ViewPicker {...control(slot, place)} view={slots[slot] ?? 'off'} groups={viewGroups(SMALL_SLOTS.has(slot))} note={sourceNote(slots[slot], sources[slot])} settings={(onSourcesChange || outline) && <>
    {onSourcesChange && <SourceSwitch place={place} view={slots[slot]} source={sources[slot]} disabled={disabled || viewsLocked} onChange={(source) => onSourcesChange({ ...sources, [slot]: source })} />}
    {outline?.(slot, place)}
  </>} onChange={(view) => onChange({ ...slots, [slot]: view })} />)
  return <fieldset className="min-w-0 space-y-2">
    <legend className="mb-2 px-2 font-medium">{label}</legend>
    {names.squares.map(squareSlot)}
    {section('wide', names.wide, <ViewPicker {...control('wide', names.wide)} wide settings={outline?.('wide', names.wide)} view={slots.wide} groups={WIDE_GROUPS} onChange={(wide) => onChange({ ...slots, wide })} />)}
  </fieldset>
}
