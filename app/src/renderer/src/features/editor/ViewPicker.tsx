import { Popover, UnstyledButton } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { Ban, Clapperboard } from '@/components/icons'
import { Spinner } from '@/components/Spinner'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { SlotMedia, SquareView, WideView } from '@/lib/api'
import { cycleTab } from './editorKeys'
import { VIEW_NAMES, type ViewGroup } from './visualizer'
import { thumbnailOf, type ThumbnailLook } from './visualizerThumbnails'

type AnyView = SquareView | WideView

function Thumbnail({ view, look, className }: { view: AnyView; look: ThumbnailLook; className: string }) {
  if (view === 'off') return <span aria-hidden="true" className={`flex items-center justify-center rounded border border-dashed border-slate-300 text-slate-400 ${className}`}><Ban size={18} /></span>
  return <img src={thumbnailOf(view, look)} alt="" className={`rounded object-cover ${className}`} />
}

function FileMark({ file, changing, className }: { file: SlotMedia | undefined; changing: boolean; className: string }) {
  return <span className={`flex items-center justify-center rounded border border-slate-300 text-slate-500 ${className}`}>{changing ? <Spinner /> : file?.kind === 'video' ? <Clapperboard size={18} aria-hidden="true" /> : <Icon name="image" size={18} aria-hidden="true" />}</span>
}

interface TileProps { view: AnyView; picked: boolean; wide: boolean; look: ThumbnailLook; disabled: boolean; onPick: () => void }

function Tile({ view, picked, wide, look, disabled, onPick }: TileProps) {
  return <UnstyledButton aria-pressed={picked} disabled={disabled} className="flex min-w-0 flex-col gap-1 rounded-lg border border-transparent p-1.5 text-left enabled:hover:bg-slate-100 disabled:opacity-40 aria-pressed:border-brand-500 aria-pressed:bg-brand-50" onClick={onPick}>
    <Thumbnail view={view} look={look} className={wide ? 'h-9 w-full' : 'aspect-square w-full'} />
    <span className="block w-full text-xs break-words">{VIEW_NAMES[view]}</span>
  </UnstyledButton>
}

interface ListProps { label: string; settings: ReactNode; trigger: RefObject<HTMLButtonElement | null>; children: ReactNode }

function ViewList({ label, settings, trigger, children }: ListProps) {
  const list = useRef<HTMLDivElement>(null)
  const [width] = useState(() => trigger.current?.offsetWidth)
  useApplyEffect(() => { (list.current?.querySelector<HTMLElement>('[aria-pressed="true"]:not(:disabled)') ?? list.current)?.focus() }, [])
  return <div ref={list} tabIndex={-1} data-playback-keys="" role="group" aria-label={label} style={{ width }} className="flex max-h-[calc(var(--view-height)/2_-_4rem)] flex-col outline-none" onKeyDown={(event) => { if (event.key === 'Tab') { cycleTab(event, event.currentTarget); event.stopPropagation() } }}>
    {settings && <div className="shrink-0 space-y-2 border-b border-slate-200 p-2">{settings}</div>}
    <div data-views="" className="ui-scrollbar min-h-0 space-y-3 overflow-y-auto overscroll-contain p-2">{children}</div>
  </div>
}

const SQUARE_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-1.5'
const WIDE_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-1.5'

interface Props<View extends AnyView> {
  place: string
  view: View
  groups: readonly ViewGroup<View>[]
  wide?: boolean
  note?: string | null
  settings?: ReactNode
  file?: SlotMedia
  changing?: boolean
  action?: ReactNode
  look: ThumbnailLook
  disabled: boolean
  viewsLocked?: boolean
  open: boolean
  onOpen: () => void
  onClose: () => void
  onChange: (view: View) => void
}

export function ViewPicker<View extends AnyView>({ place, view, groups, wide = false, note = null, settings = null, file, changing = false, action = null, look, disabled, viewsLocked = false, open, onOpen, onClose, onChange }: Props<View>) {
  const trigger = useRef<HTMLButtonElement>(null)
  const close = useLatestRef(onClose)
  useAbortableEffect((signal) => {
    if (!open) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.stopPropagation()
      close.current()
      trigger.current?.focus()
    }
    window.addEventListener('keydown', escape, true)
    signal.addEventListener('abort', () => window.removeEventListener('keydown', escape, true))
  }, [open, close])
  const tile = (item: View) => <Tile key={item} view={item} picked={!file && item === view} wide={wide} look={look} disabled={disabled || viewsLocked} onPick={() => onChange(item)} />
  const name = changing ? '사진이나 영상을 바꾸는 중' : file ? file.original_name : VIEW_NAMES[view]
  const mark = wide ? 'h-9 w-24 shrink-0' : 'size-12 shrink-0'
  const picker = <Popover open={open} onOpenChange={(next) => { if (next) onOpen(); else onClose() }} className="max-w-none min-w-0 overflow-hidden p-0" trigger={<UnstyledButton ref={trigger} aria-label={`${place} 비주얼라이저 고르기, 지금 ${name}${note ? `, ${note}` : ''}`} disabled={disabled} className="flex w-full min-w-0 items-center gap-3 rounded-lg border border-slate-200 p-1.5 text-left enabled:hover:bg-slate-50 disabled:opacity-40">
    {file || changing ? <FileMark file={file} changing={changing} className={mark} /> : <Thumbnail view={view} look={look} className={mark} />}
    <span role={changing ? 'status' : undefined} className="min-w-0 flex-1 truncate text-sm">{name}</span>
    {note && <span className="shrink-0 pr-1.5 text-xs text-slate-500">{note}</span>}
  </UnstyledButton>} content={<ViewList label={`${place} 비주얼라이저 목록`} settings={settings} trigger={trigger}>
    {groups.map(({ name, views }) => <section key={name} aria-label={name}>
      <h3 className="mb-1 text-xs text-slate-500">{name}</h3>
      <div className={wide ? WIDE_GRID : SQUARE_GRID}>{views.map(tile)}</div>
    </section>)}
  </ViewList>} />
  return action ? <div className="flex items-center gap-2"><div className="min-w-0 flex-1">{picker}</div>{action}</div> : picker
}
