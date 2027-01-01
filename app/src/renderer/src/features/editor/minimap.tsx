import { UnstyledButton } from '@thewrong/ui'
import { useRef, type PointerEvent } from 'react'
import type { TimingBlock, Waveform, WaveformKind } from '@/lib/api'
import { LANES, type LaneMutes } from './LaneHeads'
import { characterRange, windowAt, type BlockIssues } from './timelineLogic'
import type { DetailView, TimeWindow } from './useDetailView'
import { WaveCanvas } from './WaveCanvas'

type MapDrag = { pointer: number; x: number; view: TimeWindow; kind: 'move' | 'start' | 'end' }

export function useMinimap({ view, span, duration, setView }: DetailView) {
  const mapRef = useRef<HTMLDivElement>(null)
  const drag = useRef<MapDrag | null>(null)
  function begin(event: PointerEvent<HTMLElement>, kind: MapDrag['kind']): void {
    event.preventDefault(); event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointer: event.pointerId, x: event.clientX, view, kind }
  }
  function move(event: PointerEvent<HTMLElement>): void {
    const state = drag.current
    const rect = mapRef.current?.getBoundingClientRect()
    if (!state || state.pointer !== event.pointerId || !rect?.width) return
    const delta = (event.clientX - state.x) / rect.width * duration
    const min = Math.min(2, duration)
    if (state.kind === 'move') setView(windowAt(state.view[0] + delta, state.view[1] - state.view[0], duration))
    else if (state.kind === 'start') setView([Math.max(0, Math.min(state.view[1] - min, state.view[0] + delta)), state.view[1]])
    else setView([state.view[0], Math.min(duration, Math.max(state.view[0] + min, state.view[1] + delta))])
  }
  function adjustEdge(edge: 'start' | 'end', delta: number): void {
    const min = Math.min(2, duration)
    setView((previous) => edge === 'start'
      ? [Math.max(0, Math.min(previous[1] - min, previous[0] + delta)), previous[1]]
      : [previous[0], Math.min(duration, Math.max(previous[0] + min, previous[1] + delta))])
  }
  function end(): void { drag.current = null }
  function jump(event: PointerEvent<HTMLElement>): void {
    if (event.target !== event.currentTarget) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width) setView(windowAt((event.clientX - rect.left) / rect.width * duration - span / 2, span, duration))
  }
  return { mapRef, begin, move, end, adjustEdge, jump }
}

interface Content { lanes: Record<WaveformKind, Waveform | null>; mutes: LaneMutes; blocks: TimingBlock[]; issues: BlockIssues; resetIndices: ReadonlySet<number>; position: number }

export function minimap({ mapRef, begin, move, end, adjustEdge, jump }: ReturnType<typeof useMinimap>, { view, span, duration }: DetailView, { lanes, mutes, blocks, issues, resetIndices, position }: Content) {
  const mapPercent = (time: number) => time / duration * 100
  return <div ref={mapRef} className="relative min-w-0 flex-1 overflow-hidden rounded border border-slate-200 bg-slate-100" aria-label="곡 전체 미니맵" onPointerDown={jump}>
    {LANES.map(({ name }, index) => <div key={name} data-lane={name} data-muted={mutes.muted[name] || undefined} className={`pointer-events-none absolute inset-x-0 h-1/3 ${index ? 'border-t border-slate-200' : ''}`} style={{ top: `${index / LANES.length * 100}%` }}><div className={`relative h-full ${mutes.muted[name] ? 'opacity-40' : ''}`}><WaveCanvas wave={lanes[name]} height={24} /></div></div>)}
    {blocks.map((block) => { const range = characterRange(block); const level = issues.level(block.index); return range && <div key={block.index} data-minimap-index={block.index} data-problem-level={level} className={`pointer-events-none absolute bottom-0 ${level ? 'h-2' : 'h-1'} ${level === 'error' ? 'bg-rose-700' : level === 'warning' ? 'bg-amber-600' : 'bg-brand-500/60'} ${resetIndices.has(block.index) ? 'border border-dashed opacity-40' : ''}`} style={{ left: `${mapPercent(range[0])}%`, width: `${mapPercent(range[1] - range[0])}%` }} /> })}
    <div className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-(--color-playhead)" style={{ left: `${mapPercent(position)}%` }} />
    <div role="group" aria-label="보는 구간" className="absolute inset-y-0 border-2 border-brand-600 bg-brand-300/20" style={{ left: `${mapPercent(view[0])}%`, width: `${mapPercent(span)}%` }} onPointerDown={(event) => begin(event, 'move')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      {(['start', 'end'] as const).map((edge) => <UnstyledButton key={edge} focusRing="inset" aria-label={`보는 구간 ${edge === 'start' ? '시작' : '끝'} 조절`} className={`absolute inset-y-0 w-3 cursor-ew-resize bg-brand-600/60 ${edge === 'start' ? '-left-1' : '-right-1'}`} onPointerDown={(event) => begin(event, edge)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); adjustEdge(edge, (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.1 : 0.5)) } }} />)}
    </div>
  </div>
}
