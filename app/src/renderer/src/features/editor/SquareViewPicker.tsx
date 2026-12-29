import { Button, Modal, UnstyledButton } from '@thewrong/ui'
import { useState } from 'react'
import { Ban } from '@/components/icons'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import type { SquareView, VisualizerStyle } from '@/lib/api'
import { VIEW_NAMES, viewGroups } from './visualizer'
import { thumbnailOf } from './visualizerThumbnails'

function Thumbnail({ view, style, className }: { view: SquareView; style: VisualizerStyle; className: string }) {
  if (view === 'off') return <span aria-hidden="true" className={`flex items-center justify-center rounded border border-dashed border-slate-300 text-slate-400 ${className}`}><Ban size={18} /></span>
  return <img src={thumbnailOf(view, style)} alt="" className={`rounded object-cover ${className}`} />
}

interface TileProps { view: SquareView; picked: boolean; style: VisualizerStyle; onPick: (view: SquareView) => void }

function Tile({ view, picked, style, onPick }: TileProps) {
  return <UnstyledButton aria-pressed={picked} className="flex min-w-0 flex-col gap-1 rounded-lg border border-transparent p-1.5 text-left hover:bg-slate-100 aria-pressed:border-brand-500 aria-pressed:bg-brand-50" onClick={() => onPick(view)}>
    <Thumbnail view={view} style={style} className="aspect-square w-full" />
    <span className="block w-full truncate text-xs">{VIEW_NAMES[view]}</span>
  </UnstyledButton>
}

const GROUP_CLASS_NAME = 'grid grid-cols-3 gap-1.5 sm:grid-cols-5'

interface Props { place: string; view: SquareView; small: boolean; disabled: boolean; onChange: (view: SquareView) => void }

export function SquareViewPicker({ place, view, small, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const style = useVisualizerStyle()
  const close = () => setOpen(false)
  const pick = (next: SquareView) => { onChange(next); close() }
  const tile = (item: SquareView) => <Tile key={item} view={item} picked={item === view} style={style} onPick={pick} />
  return <>
    <UnstyledButton aria-label={`${place} 비주얼라이저 고르기, 지금 ${VIEW_NAMES[view]}`} aria-haspopup="dialog" disabled={disabled} className="flex w-full min-w-0 items-center gap-3 rounded-lg border border-slate-200 p-1.5 text-left enabled:hover:bg-slate-50 disabled:opacity-40" onClick={() => setOpen(true)}>
      <Thumbnail view={view} style={style} className="size-12 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-sm">{VIEW_NAMES[view]}</span>
    </UnstyledButton>
    <Modal open={open} onClose={close} title={`${place} 비주얼라이저`} widthPx={720} footer={<div className="flex justify-between border-t border-slate-200 px-5 py-4"><Button type="button" variant="secondary" appearance="outlined" onClick={() => pick('off')} disabled={view === 'off'}>끄기</Button><Button type="button" variant="secondary" appearance="outlined" onClick={close}>닫기</Button></div>}>
      <div className="space-y-4 px-5 pb-5">
        {viewGroups(small).map(({ name, views }) => <section key={name} aria-label={name}>
          <h3 className="mb-1 text-xs text-slate-500">{name}</h3>
          <div className={GROUP_CLASS_NAME}>{views.map(tile)}</div>
        </section>)}
      </div>
    </Modal>
  </>
}
