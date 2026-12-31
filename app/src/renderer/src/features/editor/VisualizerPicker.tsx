import { SegmentedControl } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { LockTip } from '@/components/LockTip'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import type { AnyLayout, MediaSlot, ScreenTheme, SlotName, SoundSource, SquareView, TrackerColors } from '@/lib/api'
import type { Tone } from './live/palette'
import { PickSection } from './PickSection'
import { takesBackdrop, type SlotFiles } from './slotMedia'
import { AddSlotFile, RemoveSlotFile } from './SlotFileActions'
import { SLOT_NAMES, type NamedSlot, type PickedSlot } from './slotNames'
import { TrackerColorPicker } from './TrackerColorPicker'
import type { AreaPick } from './useAreaPick'
import { ViewPicker } from './ViewPicker'
import { SOURCE_NAMES, WIDE_GROUPS, drawsDots, drawsSound, viewGroups, type SlotSources, type VisualizerSlots } from './visualizer'

const SMALL_SLOTS: ReadonlySet<SlotName> = new Set<SlotName>(['third', 'fourth', 'fifth', 'sixth'])

export interface SlotFileControl { files: SlotFiles; backdropsOnly?: boolean; changing: MediaSlot | null; onAdd: (slot: PickedSlot) => void; onRemove: (slot: PickedSlot) => void }

export interface TrackerColorControl { colors: TrackerColors; tone: Tone | 'auto'; onChange: (colors: TrackerColors) => void }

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
  media?: SlotFileControl
  trackerColor?: TrackerColorControl
  outline?: (slot: PickedSlot, place: string) => ReactNode
  onChange: (slots: VisualizerSlots, slot: PickedSlot) => void
  onSourcesChange?: (sources: SlotSources) => void
}

const SOURCES: readonly SoundSource[] = ['vocals', 'mr', 'both']
const FILE_SOURCE_LOCK = '사진이나 영상을 넣은 칸은 소리를 따라가지 않습니다.'
const SOURCE_LOCK = '소리를 그리는 비주얼라이저에서 고를 수 있습니다.'

function SourceSwitch({ place, view, filled, source = 'both', disabled, onChange }: { place: string; view: SquareView | undefined; filled: boolean; source?: SoundSource; disabled: boolean; onChange: (source: SoundSource) => void }) {
  const lock = filled ? FILE_SOURCE_LOCK : drawsSound(view) ? null : SOURCE_LOCK
  const locked = disabled || lock !== null
  return <LockTip fill reason={disabled ? null : lock}><SegmentedControl aria-label={`${place} 칸이 따라갈 소리`} className="h-8 w-full [&_label>span]:py-0 [&_label:has(:disabled)]:opacity-40" value={source} onValueChange={onChange} options={SOURCES.map((value) => ({ value, label: SOURCE_NAMES[value], disabled: locked }))} /></LockTip>
}

function sourceNote(view: SquareView | undefined, source: SoundSource = 'both'): string | null {
  return source !== 'both' && drawsSound(view) ? SOURCE_NAMES[source] : null
}

export function VisualizerPicker({ label, slots, sources = {}, layout, theme, dots, disabled, viewsLocked = false, pick, media, trackerColor, outline, onChange, onSourcesChange }: Props) {
  const style = useVisualizerStyle(theme)
  const look = { style, dots: drawsDots(style, dots) }
  const names = SLOT_NAMES[layout ?? 'full']
  const covered = (slot: PickedSlot) => takesBackdrop(slots[slot]) ? undefined : media?.files[slot]
  const control = (slot: PickedSlot, place: string) => ({ place, look, disabled, viewsLocked, open: slot === pick.opened, onOpen: () => pick.open(slot), onClose: pick.close, file: covered(slot), changing: media?.changing === slot, action: media?.files[slot] ? <RemoveSlotFile place={place} file={media.files[slot]} behind={takesBackdrop(slots[slot])} disabled={disabled} onClick={() => media.onRemove(slot)} /> : null })
  const settings = (slot: PickedSlot, place: string, source: ReactNode = null) => (media || source || outline) && <>
    {media && (!media.backdropsOnly || takesBackdrop(slots[slot])) && <AddSlotFile place={place} file={media.files[slot]} behind={takesBackdrop(slots[slot])} disabled={disabled} onClick={() => { pick.close(); media.onAdd(slot) }} />}
    {source}
    {outline?.(slot, place)}
  </>
  const trackerColors = (slot: SlotName, place: string) => trackerColor && takesBackdrop(slots[slot]) && <TrackerColorPicker place={place} color={trackerColor.colors[slot]} backed={media?.files[slot] !== undefined} tone={trackerColor.tone} disabled={disabled || viewsLocked} onChange={(color) => trackerColor.onChange({ ...trackerColor.colors, [slot]: color })} />
  const section = (slot: PickedSlot, place: string, content: ReactNode) => <PickSection key={slot} area={slot} pick={pick}><fieldset className="min-w-0">
    <legend className="mb-1 text-xs text-slate-500">{place}</legend>
    {content}
  </fieldset></PickSection>
  const squareSlot = ([slot, place]: NamedSlot) => section(slot, place, <ViewPicker {...control(slot, place)} view={slots[slot] ?? 'off'} groups={viewGroups(SMALL_SLOTS.has(slot))} note={covered(slot) ? null : sourceNote(slots[slot], sources[slot])} settings={settings(slot, place, onSourcesChange && <>{trackerColors(slot, place)}<SourceSwitch place={place} view={slots[slot]} filled={covered(slot) !== undefined} source={sources[slot]} disabled={disabled || viewsLocked} onChange={(source) => onSourcesChange({ ...sources, [slot]: source })} /></>)} onChange={(view) => onChange({ ...slots, [slot]: view }, slot)} />)
  return <fieldset className="min-w-0 space-y-2">
    <legend className="mb-2 px-2 font-medium">{label}</legend>
    {names.squares.map(squareSlot)}
    {section('wide', names.wide, <ViewPicker {...control('wide', names.wide)} wide settings={settings('wide', names.wide)} view={slots.wide} groups={WIDE_GROUPS} onChange={(wide) => onChange({ ...slots, wide }, 'wide')} />)}
  </fieldset>
}
