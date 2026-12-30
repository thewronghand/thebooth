import { UnstyledButton } from '@thewrong/ui'
import { useId } from 'react'
import { Ban } from '@/components/icons'
import type { SquareView } from '@/lib/api'
import { VIEW_NAMES, viewGroups } from './visualizer'
import { thumbnailOf, type ThumbnailLook } from './visualizerThumbnails'

function Thumbnail({ view, look, className }: { view: SquareView; look: ThumbnailLook; className: string }) {
  if (view === 'off') return <span aria-hidden="true" className={`flex items-center justify-center rounded border border-dashed border-slate-300 text-slate-400 ${className}`}><Ban size={18} /></span>
  return <img src={thumbnailOf(view, look)} alt="" className={`rounded object-cover ${className}`} />
}

interface TileProps { view: SquareView; picked: boolean; look: ThumbnailLook; disabled: boolean; onPick: (view: SquareView) => void }

function Tile({ view, picked, look, disabled, onPick }: TileProps) {
  return <UnstyledButton aria-pressed={picked} disabled={disabled} className="flex min-w-0 flex-col gap-1 rounded-lg border border-transparent p-1.5 text-left enabled:hover:bg-slate-100 disabled:opacity-40 aria-pressed:border-brand-500 aria-pressed:bg-brand-50" onClick={() => onPick(view)}>
    <Thumbnail view={view} look={look} className="aspect-square w-full" />
    <span className="block w-full text-xs break-words">{VIEW_NAMES[view]}</span>
  </UnstyledButton>
}

const GROUP_CLASS_NAME = 'grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-1.5'

interface Props { place: string; view: SquareView; small: boolean; look: ThumbnailLook; disabled: boolean; open: boolean; onToggle: () => void; onChange: (view: SquareView) => void }

export function SquareViewPicker({ place, view, small, look, disabled, open, onToggle, onChange }: Props) {
  const list = useId()
  const tile = (item: SquareView) => <Tile key={item} view={item} picked={item === view} look={look} disabled={disabled} onPick={onChange} />
  return <>
    <UnstyledButton aria-label={`${place} 비주얼라이저 고르기, 지금 ${VIEW_NAMES[view]}`} aria-expanded={open} aria-controls={open ? list : undefined} disabled={disabled} className="flex w-full min-w-0 items-center gap-3 rounded-lg border border-slate-200 p-1.5 text-left enabled:hover:bg-slate-50 disabled:opacity-40" onClick={onToggle}>
      <Thumbnail view={view} look={look} className="size-12 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-sm">{VIEW_NAMES[view]}</span>
    </UnstyledButton>
    {open && <div id={list} className="mt-2 space-y-3">
      {viewGroups(small).map(({ name, views }, index) => <section key={name} aria-label={name}>
        <h3 className="mb-1 text-xs text-slate-500">{name}</h3>
        <div className={GROUP_CLASS_NAME}>{index === 0 && tile('off')}{views.map(tile)}</div>
      </section>)}
    </div>}
  </>
}
