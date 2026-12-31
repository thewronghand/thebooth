import { Radio } from '@thewrong/ui'
import { useId, type ReactNode } from 'react'
import { LockTip } from '@/components/LockTip'
import type { AnyLayout, LayoutChoice } from '@/lib/api'
import { UPRIGHT_LAYOUTS, type UprightLayout } from './uprightLayout'
import { LAYOUT_NAMES } from './visualizer'

const ITEM_CLASS_NAME = 'w-full min-w-0 [&_[data-radio-content]]:flex-1 [&_[data-radio-label]]:flex-1'
const PICTURE = 'fill-slate-300'
const PANEL = 'fill-none stroke-slate-500'
const LYRIC = 'fill-[var(--color-primary)]'

interface Props {
  value: LayoutChoice | undefined
  disabled: boolean
  splitLock: string | null
  onChange: (layout: LayoutChoice | undefined) => void
}

function Drawing({ children, upright = false }: { children: ReactNode; upright?: boolean }) {
  return <svg aria-hidden="true" viewBox={upright ? '0 0 45 97' : '0 0 80 45'} className={`block h-auto max-w-full rounded ${upright ? 'w-12' : 'w-20'} border border-slate-300 bg-surface`}>{children}</svg>
}

function FullDrawing() {
  return <Drawing>
    <rect width="80" height="45" className={PICTURE} />
    <rect x="6" y="7" width="38" height="4" rx="2" className={LYRIC} />
    <rect x="36" y="16" width="38" height="4" rx="2" className={LYRIC} />
    <rect x="4.5" y="27.5" width="14" height="14" rx="1" className={PANEL} />
    <rect x="22.5" y="34.5" width="53" height="7" rx="1" className={PANEL} />
  </Drawing>
}

function TallDrawing() {
  return <Drawing>
    <rect x="3" y="3" width="15" height="39" rx="1" className={PICTURE} />
    <rect x="22" y="8" width="30" height="4" rx="2" className={LYRIC} />
    <rect x="22" y="16" width="22" height="4" rx="2" className={LYRIC} />
    <rect x="22.5" y="27.5" width="34" height="14" rx="1" className={PANEL} />
    <rect x="60.5" y="3.5" width="16" height="17" rx="1" className={PANEL} />
    <rect x="60.5" y="24.5" width="16" height="17" rx="1" className={PANEL} />
  </Drawing>
}

function SheetDrawing() {
  return <Drawing>
    <rect x="3.5" y="3.5" width="53" height="22" rx="1" className={PANEL} />
    <rect x="7" y="8" width="40" height="5" rx="2.5" className={LYRIC} />
    <rect x="7" y="16" width="30" height="5" rx="2.5" className={LYRIC} />
    <rect x="60" y="3" width="17" height="13" rx="1" className={PICTURE} />
    <rect x="60.5" y="19.5" width="16" height="22" rx="1" className={PANEL} />
    <rect x="3.5" y="29.5" width="20" height="12" rx="1" className={PANEL} />
    <rect x="27.5" y="29.5" width="29" height="12" rx="1" className={PANEL} />
  </Drawing>
}

function CollageDrawing() {
  return <Drawing>
    <rect x="3" y="3" width="14" height="12" rx="1" className={PICTURE} />
    <rect x="3.5" y="18.5" width="6" height="10" rx="1" className={PANEL} />
    <rect x="3.5" y="31.5" width="6" height="10" rx="1" className={PANEL} />
    <rect x="12" y="18" width="6" height="24" rx="1" className={PICTURE} />
    <rect x="21" y="6" width="36" height="5" rx="2.5" className={LYRIC} />
    <rect x="21" y="16" width="22" height="3" rx="1.5" className={LYRIC} />
    <rect x="21.5" y="27.5" width="36" height="14" rx="1" className={PANEL} />
    <circle cx="69" cy="10" r="6" className={PANEL} />
    <path d="M62 34h4v-6h5v9h6" className={PANEL} />
  </Drawing>
}

function StripDrawing() {
  return <Drawing>
    <rect x="52" y="12" width="25" height="19" className={PICTURE} />
    <path d="M3.5 3.5h73v38h-73zM3.5 11.5h73M3.5 31.5h73M51.5 11.5v30M19 31.5v10M31.5 31.5v10" className={PANEL} />
    <rect x="7" y="16" width="36" height="5" rx="2.5" className={LYRIC} />
    <rect x="7" y="25" width="22" height="3" rx="1.5" className={LYRIC} />
  </Drawing>
}

function GaugeDrawing() {
  return <Drawing>
    <rect x="3" y="3" width="13" height="27" rx="1" className={PICTURE} />
    <rect x="19.5" y="3.5" width="28" height="12" rx="1" className={PANEL} />
    <circle cx="56" cy="9.5" r="5" className={PANEL} />
    <rect x="64.5" y="3.5" width="12" height="12" rx="1" className={PANEL} />
    <rect x="19.5" y="18.5" width="20" height="11" rx="1" className={PANEL} />
    <rect x="42.5" y="18.5" width="15" height="11" rx="1" className={PANEL} />
    <circle cx="69" cy="24" r="5" className={PANEL} />
    <path d="M69 24l3-3" className={PANEL} />
    <rect x="23" y="34" width="34" height="3" rx="1.5" className={LYRIC} />
    <rect x="30" y="40" width="20" height="2" rx="1" className={LYRIC} />
  </Drawing>
}

function SceneDrawing() {
  return <Drawing>
    <rect x="3" y="3" width="49" height="26" rx="1" className={PICTURE} />
    <rect x="10" y="33" width="35" height="3" rx="1.5" className={LYRIC} />
    <rect x="18" y="39" width="19" height="2" rx="1" className={LYRIC} />
    <rect x="55.5" y="3.5" width="21" height="11" rx="1" className={PANEL} />
    <path d="M55.5 26.5l8-9h5l8 9zM66 17.5v9" className={PANEL} />
    <rect x="55.5" y="29.5" width="9" height="12" rx="1" className={PANEL} />
    <circle cx="72" cy="35.5" r="4.5" className={PANEL} />
  </Drawing>
}

function PanelDrawing() {
  return <Drawing upright>
    <rect x="3.5" y="6.5" width="15" height="18" rx="1" className={PANEL} />
    <rect x="21" y="6" width="21" height="19" rx="1" className={PICTURE} />
    <rect x="3" y="29" width="32" height="3" rx="1.5" className={LYRIC} />
    <rect x="3" y="35" width="22" height="2" rx="1" className={LYRIC} />
    <rect x="3.5" y="42.5" width="38" height="16" rx="1" className={PANEL} />
    <circle cx="11" cy="67.5" r="6" className={PANEL} />
    <rect x="21.5" y="61.5" width="20" height="12" rx="1" className={PANEL} />
    <path d="M3.5 76.5h11v13h-11zM17 76.5h11v13h-11zM30.5 76.5h11v13h-11z" className={PANEL} />
  </Drawing>
}

function CinemaDrawing() {
  return <Drawing upright>
    <rect y="5" width="45" height="25" className={PICTURE} />
    <rect x="8" y="34" width="29" height="3" rx="1.5" className={LYRIC} />
    <rect x="13" y="40" width="19" height="2" rx="1" className={LYRIC} />
    <rect x="3.5" y="45.5" width="38" height="15" rx="1" className={PANEL} />
    <path d="M3.5 63.5h18v11h-18zM24.5 63.5h17v11h-17zM3.5 77.5h18v11h-18zM24.5 77.5h17v11h-17z" className={PANEL} />
  </Drawing>
}

function PosterDrawing() {
  return <Drawing upright>
    <rect x="3" y="6" width="19" height="44" rx="1" className={PICTURE} />
    <path d="M25.5 6.5h16v12h-16zM25.5 21.5h16v13h-16zM25.5 37.5h16v12h-16z" className={PANEL} />
    <rect x="3" y="54" width="32" height="3" rx="1.5" className={LYRIC} />
    <rect x="3" y="60" width="22" height="2" rx="1" className={LYRIC} />
    <rect x="3.5" y="65.5" width="38" height="11" rx="1" className={PANEL} />
    <path d="M3.5 79.5h11v9h-11zM17 79.5h11v9h-11zM30.5 79.5h11v9h-11z" className={PANEL} />
  </Drawing>
}

function DuoDrawing() {
  return <Drawing upright>
    <rect x="3" y="6" width="23" height="21" rx="1" className={PICTURE} />
    <path d="M28.5 6.5h13v11h-13zM28.5 20.5h13v6h-13z" className={PANEL} />
    <rect x="3" y="31" width="32" height="3" rx="1.5" className={LYRIC} />
    <rect x="3" y="37" width="22" height="2" rx="1" className={LYRIC} />
    <rect x="3.5" y="42.5" width="38" height="13" rx="1" className={PANEL} />
    <rect x="3.5" y="58.5" width="18" height="15" rx="1" className={PANEL} />
    <rect x="24" y="58" width="18" height="16" rx="1" className={PICTURE} />
    <path d="M3.5 76.5h18v12h-18zM24.5 76.5h17v12h-17z" className={PANEL} />
  </Drawing>
}

function TwinDrawing() {
  return <Drawing upright>
    <rect x="3" y="6" width="13" height="34" rx="1" className={PICTURE} />
    <path d="M18.5 6.5h23v12h-23zM18.5 21.5h23v18h-23z" className={PANEL} />
    <rect x="3" y="44" width="36" height="3" rx="1.5" className={LYRIC} />
    <rect x="3" y="50" width="24" height="2" rx="1" className={LYRIC} />
    <rect x="3" y="56" width="13" height="33" rx="1" className={PICTURE} />
    <path d="M18.5 56.5h23v15h-23zM18.5 74.5h10v14h-10zM31.5 74.5h10v14h-10z" className={PANEL} />
  </Drawing>
}

function PillarDrawing() {
  return <Drawing upright>
    <rect x="3" y="6" width="14" height="83" rx="1" className={PICTURE} />
    <path d="M19.5 6.5h22v10h-22zM19.5 19.5h22v16h-22zM19.5 38.5h9v10h-9zM32.5 38.5h9v10h-9zM19.5 51.5h22v11h-22z" className={PANEL} />
    <rect x="20" y="68" width="22" height="3" rx="1.5" className={LYRIC} />
    <rect x="20" y="74" width="17" height="3" rx="1.5" className={LYRIC} />
    <rect x="20" y="84" width="14" height="2" rx="1" className={LYRIC} />
  </Drawing>
}

const UPRIGHT_DRAWINGS: Record<UprightLayout, ReactNode> = { panel: <PanelDrawing />, cinema: <CinemaDrawing />, poster: <PosterDrawing />, duo: <DuoDrawing />, twin: <TwinDrawing />, pillar: <PillarDrawing /> }

export function UprightLayoutPicker({ value, disabled, onChange }: { value: UprightLayout; disabled: boolean; onChange: (layout: UprightLayout) => void }) {
  const name = useId()
  return <fieldset className="min-w-0">
    <legend className="mb-2 font-medium">레이아웃</legend>
    <Radio.Group className="grid grid-cols-2 gap-1.5">
      {UPRIGHT_LAYOUTS.map((layout) => <LayoutCard key={layout} name={name} layout={layout} drawing={UPRIGHT_DRAWINGS[layout]} checked={value === layout} disabled={disabled} onPick={() => onChange(layout)} />)}
    </Radio.Group>
  </fieldset>
}

interface CardProps { name: string; layout: AnyLayout | 'full'; drawing: ReactNode; checked: boolean; disabled: boolean; onPick: () => void }

function LayoutCard({ name, layout, drawing, checked, disabled, onPick }: CardProps) {
  return <Radio.Item name={name} value={layout} checked={checked} disabled={disabled} onChange={onPick} className={ITEM_CLASS_NAME}>
    <span className="flex w-full min-w-0 flex-col gap-1.5">{drawing}<span className="text-xs">{LAYOUT_NAMES[layout]}</span></span>
  </Radio.Item>
}

export function LayoutPicker({ value, disabled, splitLock, onChange }: Props) {
  const name = useId()
  const card = (layout: LayoutChoice | undefined, drawing: ReactNode, locked = false) =>
    <LayoutCard name={name} layout={layout ?? 'full'} drawing={drawing} checked={value === layout} disabled={disabled || locked} onPick={() => onChange(layout)} />
  return <fieldset className="min-w-0">
    <legend className="mb-2 font-medium">레이아웃</legend>
    <Radio.Group className="grid grid-cols-2 gap-1.5">
      {card(undefined, <FullDrawing />)}
      <LockTip fill reason={splitLock}>{card('tall', <TallDrawing />, splitLock !== null)}</LockTip>
      <LockTip fill reason={splitLock}>{card('sheet', <SheetDrawing />, splitLock !== null)}</LockTip>
      <LockTip fill reason={splitLock}>{card('collage', <CollageDrawing />, splitLock !== null)}</LockTip>
      <LockTip fill reason={splitLock}>{card('strip', <StripDrawing />, splitLock !== null)}</LockTip>
      <LockTip fill reason={splitLock}>{card('gauge', <GaugeDrawing />, splitLock !== null)}</LockTip>
      <LockTip fill reason={splitLock}>{card('scene', <SceneDrawing />, splitLock !== null)}</LockTip>
    </Radio.Group>
  </fieldset>
}
