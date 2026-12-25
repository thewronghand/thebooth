import { Button, Tooltip, UnstyledButton } from '@thewrong/ui'
import { useMemo, useRef, useState, type CSSProperties, type FocusEvent, type PointerEvent } from 'react'
import { TruncatedText } from '@/components/TruncatedText'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { IconAction } from '@/features/songs/IconAction'
import type { Api, TimingBlock, TimingProblem, Waveform, WaveformKind } from '@/lib/api'
import { timeout } from '@/lib/scheduler'
import { LaneHeads, LANES, type LaneMutes } from './LaneHeads'
import { NoteCanvas } from './NoteCanvas'
import { PitchTools } from './PitchTools'
import { PitchTrack } from './PitchTrack'
import { formatTime } from './timeFormat'
import { besideRange, blockRows, blockSpan, blockStyle, characterRange, distributeCharacters, moveBlock, moveBlocks, moveBoundary, moveCharacters, outerRange, resizeBlock, revealRange, sameSlotIssues, snapDelta, touching, windowAt, zoomAround, type Drafts } from './timelineLogic'
import { TrackSwitch, type TrackMode } from './TrackSwitch'
import { useLaneWave } from './useLaneWave'
import { usePitchEditor, type PitchSource } from './usePitchEditor'
import { useSyllableView } from './useSyllableView'

function detailTrackSize(fill: boolean, detailHeight: number | undefined, compact: 'normal' | 'short'): { className: string; style?: CSSProperties } {
  if (fill) return { className: 'min-h-20 flex-1' }
  if (detailHeight !== undefined) return { className: 'shrink-0', style: { height: detailHeight } }
  return { className: compact === 'short' ? 'h-20 shrink-0' : 'h-[clamp(112px,calc(var(--view-height)*0.2),220px)] shrink-0' }
}

const SYLLABLE_ROW = {
  normal: { height: 'h-20', covered: '-bottom-[84px]' },
  short: { height: 'h-12', covered: '-bottom-[52px]' }
} as const

const TOOLS = {
  zoomIn: { label: '확대', icon: 'zoomIn', description: '아래 상세 타임라인을 두 배로 확대합니다.' },
  zoomOut: { label: '축소', icon: 'zoomOut', description: '상세 타임라인을 두 배 넓은 구간으로 봅니다.' },
  fitBlock: { label: '블록에 맞춤', icon: 'fitBlock', description: '선택한 블록이 꽉 차게 상세 타임라인을 확대합니다.' },
  fitSong: { label: '곡 전체', icon: 'fitSong', description: '상세 타임라인에 곡 처음부터 끝까지 보이게 합니다.' }
} as const
const SYLLABLE_TOOLS = {
  zoomIn: { label: '음절 줄 확대', icon: 'zoomIn', factor: 1 / 2 },
  zoomOut: { label: '음절 줄 축소', icon: 'zoomOut', factor: 2 }
} as const
const SNAP = { label: '클립', icon: 'snap', description: '블록을 끌 때 다른 블록의 양 끝이나 멈춰 있는 재생 위치에 붙입니다.' } as const
const SNAP_PIXELS = 8
const DISTRIBUTE = { label: '균등 분배', icon: 'distribute', description: '선택한 블록의 음절들을 같은 길이로 나눕니다.' } as const
const FLOATING_TOOL_WIDTH = 35
const FLOATING_TOOL_GAP = 10
const SYLLABLE_TOOLS_WIDTH = 56
const FLOATING_TOOL_CHIP = 'rounded-control-mini bg-surface shadow-sm ring-1 ring-slate-300'
const PICKED_DISTRIBUTE = '고른 음절들을 같은 길이로 나눕니다.'
const WAITING = '파형이 준비되면 쓸 수 있습니다.'
const explain = (description: string, reason: string) => `${description} ${reason}`

const SKELETON_BARS = Array.from({ length: 72 }, (_, index) => Math.round((0.2 + 0.7 * Math.abs(Math.sin(index * 0.45) * Math.cos(index * 0.13))) * 100))

type PlaceholderWave = 'idle' | 'loading' | 'error'
const WAVE_STATUS: Record<PlaceholderWave, string> = { idle: '아직 파형이 없습니다', loading: '파형을 준비하는 중', error: '파형을 불러오지 못했습니다.' }

function WaveformSkeleton({ active }: { active: boolean }) {
  return <div aria-hidden="true" data-wave-skeleton={active ? 'loading' : 'idle'} className="flex h-12 w-full items-center gap-[3px] px-3">
    {SKELETON_BARS.map((height, index) => <span key={index} className={`min-w-0 flex-1 rounded-full ${active ? 'bg-slate-300 motion-safe:animate-pulse' : 'bg-slate-200'}`} style={{ height: `${height}%`, animationDelay: active ? `${(index % 24) * 60}ms` : undefined }} />)}
  </div>
}

export function TimelinePlaceholder({ wave, mutes, fill, detailHeight, compact }: { wave: PlaceholderWave; mutes: LaneMutes; fill: boolean; detailHeight?: number; compact: 'normal' | 'short' }) {
  const trackSize = detailTrackSize(fill, detailHeight, compact)
  return <section className={`flex shrink-0 flex-col gap-1 bg-surface px-3 py-2 ${fill ? 'grow' : ''}`} aria-label="타임라인">
    <div className="flex shrink-0 flex-wrap items-center gap-1 text-xs"><strong className="mr-2">타임라인</strong><TrackSwitch mode="lyrics" lock={WAITING} onChange={() => {}} />{Object.values(TOOLS).map((tool) => <IconAction key={tool.icon} {...tool} disabled reason={explain(tool.description, WAITING)} onClick={() => {}} />)}
      <IconAction {...SNAP} disabled reason={explain(SNAP.description, WAITING)} onClick={() => {}} />
    </div>
    <div className="flex shrink-0 gap-2"><LaneHeads {...mutes} /><div className="min-w-0 flex-1 rounded border border-slate-200 bg-slate-100" aria-hidden="true" /></div>
    <div data-detail-size role="status" aria-label="상세 타임라인" className={`flex items-center justify-center rounded border border-slate-200 bg-slate-50 text-sm text-slate-500 ${trackSize.className}`} style={trackSize.style}>
      {wave === 'error' ? WAVE_STATUS.error : <><WaveformSkeleton active={wave === 'loading'} /><span className="sr-only">{WAVE_STATUS[wave]}</span></>}
    </div>
  </section>
}

export type EmptyTimeline = 'no-lyrics' | 'needs-alignment' | 'loading' | 'error' | 'empty'

interface Props {
  api: Api
  songId: string
  waveform: Waveform
  mutes: LaneMutes
  blocks: TimingBlock[]
  selected: number | null
  selectionVersion: number
  editable: boolean
  busy: boolean
  emptyState: EmptyTimeline
  resetIndices: ReadonlySet<number>
  drafts: Drafts
  compact: 'normal' | 'short'
  fill: boolean
  problems: TimingProblem[]
  pitch: PitchSource
  position: number
  playing: boolean
  detailHeight?: number
  reveal?: number
  snap: boolean
  stopped: boolean
  onSnapChange: (snap: boolean) => void
  onSelect: (index: number, openInspector: boolean) => void
  onChange: (change: TimingBlock | TimingBlock[], gesture?: string) => void
  onSeek: (time: number) => void
  onAddLyrics: () => void
  onShowLyrics: () => void
}

type View = [number, number]
type PointerPosition = Pick<PointerEvent<HTMLElement>, 'pointerId' | 'clientX' | 'clientY'>
type Drag = { pointer: number; x: number; y: number; block: TimingBlock; members: TimingBlock[]; kind: 'move' | 'start' | 'end'; dragged: boolean; shift: boolean; gesture: string }
type CharSelection = { block: number; first: number; last: number; anchor: number }
type CharDrag = { pointer: number; x: number; y: number; block: TimingBlock; first: number; last: number; index: number; collapse: boolean; dragged: boolean; gesture: string }
type TrackPoint = { across: number; y: number; height: number }
type Marquee = { pointer: number; clientX: number; clientY: number; from: { time: number; y: number }; at: TrackPoint; base: number[]; dragged: boolean }
const ordered = (one: number, other: number): [number, number] => one <= other ? [one, other] : [other, one]
type Band = { pointer: number; from: number; to: number }
type MapDrag = { pointer: number; x: number; view: View; kind: 'move' | 'start' | 'end' }

function WaveCanvas({ wave, height }: { wave: Waveform | null; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useAbortableEffect((signal) => {
    const element = canvas.current
    if (!element || !wave) return
    const draw = () => {
      const rect = element.getBoundingClientRect()
      if (!rect.width) return
      const ratio = window.devicePixelRatio || 1
      element.width = Math.ceil(rect.width * ratio); element.height = Math.ceil(height * ratio)
      const context = element.getContext('2d')
      if (!context) return
      context.clearRect(0, 0, element.width, element.height)
      context.strokeStyle = getComputedStyle(element).getPropertyValue('--color-waveform'); context.lineWidth = ratio
      context.beginPath()
      wave.values.forEach(([low, high], index) => {
        const x = index / Math.max(1, wave.points - 1) * element.width
        context.moveTo(x, (1 - high) * element.height / 2)
        context.lineTo(x, (1 - low) * element.height / 2)
      })
      context.stroke()
    }
    draw()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(draw)
    observer?.observe(element)
    signal.addEventListener('abort', () => observer?.disconnect())
  }, [wave, height])
  return <canvas ref={canvas} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" />
}

export function Timeline({ api, songId, waveform, mutes, blocks, selected, selectionVersion, editable, busy, emptyState, resetIndices, drafts, compact, fill, problems, pitch, position, playing, detailHeight, reveal = 0, snap, stopped, onSnapChange, onSelect, onChange, onSeek, onAddLyrics, onShowLyrics }: Props) {
  const duration = waveform.duration
  const [view, setView] = useState<View>(() => windowAt(0, Math.min(duration, 20), duration))
  const [width, setWidth] = useState(800)
  const [detail, setDetail] = useState<Waveform | null>(null)
  const [waveError, setWaveError] = useState<string | null>(null)
  const [mode, setMode] = useState<TrackMode>('lyrics')
  const pitching = mode === 'pitch' && pitch.lock === null
  const pitchEditor = usePitchEditor(pitch)
  const mr = useLaneWave(api, songId, 'mr', waveform)
  const original = useLaneWave(api, songId, 'original', waveform)
  const lanes: Record<WaveformKind, Waveform | null> = { vocals: waveform, mr: mr.wave, original: original.wave }
  const laneError = [mr.error, original.error].filter(Boolean).join(' ')
  const map = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const syllables = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const currentBlocks = useLatestRef(blocks)
  const releaseDragListeners = useRef<(() => void) | null>(null)
  const handledPointerEvents = useRef(new WeakSet<Event>())
  const mapDrag = useRef<MapDrag | null>(null)
  const gestures = useRef(0)
  const charDrag = useRef<CharDrag | null>(null)
  const boundaryGesture = useRef('')
  const [keptGroup, setGroup] = useState<ReadonlySet<number>>(() => new Set())
  const [charSelection, setCharSelection] = useState<CharSelection | null>(null)
  const [band, setBand] = useState<Band | null>(null)
  const [marquee, setMarquee] = useState<Marquee | null>(null)
  const [snapLine, setSnapLine] = useState<number | null>(null)
  const [blockHeld, setBlockHeld] = useState(false)
  const [notice, setNotice] = useState<{ block: number; text: string } | null>(null)
  const blockRefs = useRef<Record<number, HTMLButtonElement | null>>({})
  const [handledSelection, setHandledSelection] = useState('')
  const [handledReveal, setHandledReveal] = useState(reveal)
  const selectedBlock = blocks.find((block) => block.index === selected)
  const picked = selectedBlock && charSelection?.block === selectedBlock.index && charSelection.last < selectedBlock.chars.length ? charSelection : null
  const span = view[1] - view[0]
  const percent = (time: number) => (time - view[0]) / span * 100
  const mapPercent = (time: number) => time / duration * 100
  const rows = useMemo(() => blockRows(blocks), [blocks])
  const visibleBlocks = blocks.filter((block) => { const range = characterRange(block); return range && range[1] >= view[0] && range[0] <= view[1] })
  const group = marquee?.dragged ? new Set([...marquee.base, ...blocksInside(marquee)]) : keptGroup
  const grouped = (index: number) => group.size > 1 && group.has(index)
  if (!marquee && keptGroup.size && (selected === null || !keptGroup.has(selected))) setGroup(new Set())
  const localIssues = sameSlotIssues(blocks, drafts)
  const issuesFor = (index: number) => [...problems.filter((item) => item.index === index), ...localIssues.filter((item) => item.index === index && !problems.some((server) => server.index === index && server.code === item.code))]
  const levelFor = (index: number) => {
    const issues = issuesFor(index)
    return issues.some((item) => item.level === 'error') ? 'error' : issues.some((item) => item.level === 'warning') ? 'warning' : undefined
  }
  let target = view
  const selectionKey = selectedBlock ? `${selectedBlock.index}:${selectionVersion}` : ''
  const selectionRange = selectedBlock && handledSelection !== selectionKey ? characterRange(selectedBlock) : null
  if (selectionRange) {
    setHandledSelection(selectionKey)
    if (!(selectionRange[1] >= view[0] && selectionRange[0] <= view[1])) target = windowAt((selectionRange[0] + selectionRange[1] - span) / 2, span, duration)
  }
  const revealing = handledReveal !== reveal
  if (revealing) setHandledReveal(reveal)
  if ((playing && !marquee && !pitchEditor.marquee || revealing) && !(position >= target[0] && position <= target[1])) target = windowAt(position - span * 0.1, span, duration)
  if (!Object.is(target[0], view[0]) || !Object.is(target[1], view[1])) setView(target)

  const selectedRange = selectedBlock ? characterRange(selectedBlock) : null
  const syllableBar = useSyllableView({ bar: syllables, timeline: view, moveTimeline: setView, block: pitching ? null : selectedBlock?.index ?? null, range: selectedRange, duration })
  const syllableView = syllableBar.view
  const syllableSpan = syllableView[1] - syllableView[0]
  const syllablePercent = (time: number) => (time - syllableView[0]) / syllableSpan * 100

  useAbortableEffect((signal) => { signal.addEventListener('abort', () => releaseDragListeners.current?.()) }, [])

  useAbortableEffect((signal) => {
    const element = track.current
    if (!element) return
    const measure = () => setWidth(Math.max(1, Math.round(element.getBoundingClientRect().width)))
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(element)
    signal.addEventListener('abort', () => observer?.disconnect())
  }, [])
  useAbortableEffect((signal) => {
    timeout(() => {
      void api.getWaveformRange(songId, view[0], view[1], Math.min(10000, Math.max(1, width))).then((result) => {
        if (!signal.aborted) { setDetail(result); setWaveError(null) }
      }).catch(() => { if (!signal.aborted) { setDetail(null); setWaveError('상세 파형을 불러오지 못했습니다.') } })
    }, 150, signal)
  }, [api, songId, view, width])

  function choose(index: number, openInspector: boolean): void {
    onSelect(index, openInspector)
    if (openInspector) blockRefs.current[index]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }
  function changeTrack(next: TrackMode, byPointer: boolean): void {
    setMode(next)
    if (!byPointer) return
    if (next === 'pitch') pitchEditor.requestFocus('roll')
    else track.current?.focus({ preventScroll: true })
  }
  function zoom(factor: number): void { setView(zoomAround(view, factor, (view[0] + view[1]) / 2, duration)) }
  useAbortableEffect((signal) => {
    const element = track.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      if (event.ctrlKey || event.metaKey) {
        const rect = element.getBoundingClientRect()
        const center = view[0] + Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width))) * span
        setView(zoomAround(view, event.deltaY > 0 ? 1.2 : 1 / 1.2, center, duration))
      } else setView(windowAt(view[0] + (event.deltaX || event.deltaY) / Math.max(1, width) * span, span, duration))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    signal.addEventListener('abort', () => element.removeEventListener('wheel', wheel))
  }, [duration, span, view, width])
  function beginMap(event: PointerEvent<HTMLElement>, kind: MapDrag['kind']): void {
    event.preventDefault(); event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    mapDrag.current = { pointer: event.pointerId, x: event.clientX, view, kind }
  }
  function moveMap(event: PointerEvent<HTMLElement>): void {
    const state = mapDrag.current
    const rect = map.current?.getBoundingClientRect()
    if (!state || state.pointer !== event.pointerId || !rect?.width) return
    const delta = (event.clientX - state.x) / rect.width * duration
    const min = Math.min(2, duration)
    if (state.kind === 'move') setView(windowAt(state.view[0] + delta, state.view[1] - state.view[0], duration))
    else if (state.kind === 'start') setView([Math.max(0, Math.min(state.view[1] - min, state.view[0] + delta)), state.view[1]])
    else setView([state.view[0], Math.min(duration, Math.max(state.view[0] + min, state.view[1] + delta))])
  }
  function adjustMapEdge(edge: 'start' | 'end', delta: number): void {
    const min = Math.min(2, duration)
    setView((previous) => edge === 'start'
      ? [Math.max(0, Math.min(previous[1] - min, previous[0] + delta)), previous[1]]
      : [previous[0], Math.min(duration, Math.max(previous[0] + min, previous[1] + delta))])
  }
  function leaveKeyboardFocus(pressed: HTMLElement): void {
    const element = track.current
    const active = element?.ownerDocument?.activeElement
    if (active && active !== pressed) element.focus({ preventScroll: true })
  }
  function beginBlock(event: PointerEvent<HTMLElement>, block: TimingBlock, part: Drag['kind']): void {
    if (drag.current) return
    event.preventDefault(); event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId); leaveKeyboardFocus(event.currentTarget)
    const kind = grouped(block.index) ? 'move' : part
    const members = kind === 'move' && grouped(block.index) ? blocks.filter((item) => group.has(item.index)) : [block]
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, block, members, kind, dragged: false, shift: event.shiftKey, gesture: nextGesture() }
    setBlockHeld(true)
    // 외부 제약: 브라우저가 포인터 캡처를 놓기 전에 해제할 수 있다.
    const fallbackMove = (next: globalThis.PointerEvent) => { if (!handledPointerEvents.current.has(next)) movePointer(next) }
    const fallbackEnd = (next: globalThis.PointerEvent) => endPointer(next)
    const fallbackCancel = (next: globalThis.PointerEvent) => { if (drag.current?.pointer === next.pointerId) cancelPointer() }
    window.addEventListener('pointermove', fallbackMove)
    window.addEventListener('pointerup', fallbackEnd)
    window.addEventListener('pointercancel', fallbackCancel)
    releaseDragListeners.current = () => {
      window.removeEventListener('pointermove', fallbackMove)
      window.removeEventListener('pointerup', fallbackEnd)
      window.removeEventListener('pointercancel', fallbackCancel)
      releaseDragListeners.current = null
    }
  }
  function latestBlocks(members: TimingBlock[]): TimingBlock[] { return members.map((member) => currentBlocks.current.find((block) => block.index === member.index) ?? member) }
  function movePointer(event: PointerPosition): void {
    const state = drag.current
    const rect = track.current?.getBoundingClientRect()
    if (!state || state.pointer !== event.pointerId || !rect?.width) return
    if (!state.dragged && Math.hypot(event.clientX - state.x, event.clientY - state.y) <= 3) return
    if (!state.dragged) { state.dragged = true; state.members = latestBlocks(state.members); state.block = latestBlocks([state.block])[0]; if (state.members.length < 2 && group.size) setGroup(new Set()); if (editable) choose(state.block.index, false) }
    if (!editable) return
    const range = characterRange(state.block)
    if (!range) return
    const outer = outerRange(state.members) ?? range
    const edges = state.kind === 'move' ? [...range, ...outer] : [range[state.kind === 'start' ? 0 : 1]]
    const moving = new Set(state.members.map((member) => member.index))
    const targets = snap ? [...blocks.flatMap((other) => moving.has(other.index) ? [] : characterRange(other) ?? []), ...(stopped ? [position] : [])].filter((time) => time >= view[0] && time <= view[1]) : []
    const delta = snapDelta(edges, targets, (event.clientX - state.x) / rect.width * span, SNAP_PIXELS / rect.width * span)
    if (state.kind === 'move' && state.members.length > 1) {
      const moved = moveBlocks(state.members, delta, duration)
      const grabbed = moved.find((member) => member.index === state.block.index)
      setSnapLine(touching([...(grabbed && characterRange(grabbed) || []), ...(outerRange(moved) ?? [])], targets))
      onChange(moved, state.gesture); return
    }
    const next = state.kind === 'move' ? moveBlock(state.block, delta, duration) : state.kind === 'start'
      ? resizeBlock(state.block, Math.max(0, range[0] + delta), range[1], duration)
      : resizeBlock(state.block, range[0], Math.min(duration, range[1] + delta), duration)
    const [start, end] = characterRange(next)!
    setSnapLine(touching(state.kind === 'move' ? [start, end] : [state.kind === 'start' ? start : end], targets))
    onChange(next, state.gesture)
  }
  function localMove(event: PointerEvent<HTMLElement>): void {
    if (event.nativeEvent) handledPointerEvents.current.add(event.nativeEvent)
    movePointer(event)
  }
  function endPointer(event: PointerPosition): void {
    const state = drag.current
    if (!state || state.pointer !== event.pointerId) return
    movePointer(event)
    if (!state.dragged) {
      choose(state.block.index, true)
      if (state.shift && state.kind === 'move') setGroup(new Set([...(group.size ? group : selected !== null ? [selected] : []), state.block.index]))
      else if (group.size) setGroup(new Set())
    }
    cancelPointer()
  }
  function cancelPointer(): void { drag.current = null; setBlockHeld(false); setSnapLine(null); releaseDragListeners.current?.() }
  function trackPoint(event: PointerPosition): TrackPoint | null {
    const element = track.current
    if (!element?.clientWidth) return null
    const { left, top } = element.getBoundingClientRect()
    return { across: Math.max(0, Math.min(1, (event.clientX - left - element.clientLeft) / element.clientWidth)), y: event.clientY - top - element.clientTop, height: element.clientHeight }
  }
  function beginMarquee(event: PointerEvent<HTMLElement>): void {
    if (event.target !== event.currentTarget || event.button || drag.current || marquee) return
    const at = trackPoint(event)
    if (!at) return
    event.currentTarget.setPointerCapture(event.pointerId)
    setMarquee({ pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY, from: { time: view[0] + at.across * span, y: at.y }, at, base: event.shiftKey ? group.size ? [...group] : selected !== null ? [selected] : [] : [], dragged: false })
  }
  function stretchMarquee(event: PointerPosition): Marquee | null {
    const at = trackPoint(event)
    if (!at || !marquee || marquee.pointer !== event.pointerId) return null
    return { ...marquee, at, dragged: marquee.dragged || Math.hypot(event.clientX - marquee.clientX, event.clientY - marquee.clientY) > 3 }
  }
  function moveMarquee(event: PointerPosition): void {
    const next = stretchMarquee(event)
    if (next?.dragged) setMarquee(next)
  }
  function endMarquee(event: PointerPosition): void {
    const final = stretchMarquee(event)
    if (!final) return
    const chosen = [...new Set([...final.base, ...(final.dragged ? blocksInside(final) : [])])].sort((left, right) => left - right)
    const lead = selected !== null && chosen.includes(selected) ? selected : visibleBlocks.find((block) => chosen.includes(block.index))?.index ?? chosen.at(0)
    if (final.dragged && lead !== undefined && lead !== selected) choose(lead, false)
    setMarquee(null); setGroup(new Set(chosen.length > 1 ? chosen : []))
  }
  function marqueeBox({ from, at }: Marquee): { times: [number, number]; heights: [number, number] } {
    return { times: ordered(from.time, view[0] + at.across * span), heights: ordered(from.y, at.y) }
  }
  function marqueeStyle(current: Marquee): CSSProperties {
    const { times, heights } = marqueeBox(current)
    return { left: `${percent(times[0])}%`, width: `${(times[1] - times[0]) / span * 100}%`, top: heights[0], height: heights[1] - heights[0] }
  }
  function blocksInside(current: Marquee): number[] {
    const { times, heights } = marqueeBox(current)
    return blocks.filter((block) => {
      const range = characterRange(block); const place = rows.get(block.index)
      if (!range || !place) return false
      const [top, bottom] = blockSpan(block.index, place, current.at.height)
      return range[1] > times[0] && range[0] < times[1] && bottom > heights[0] && top < heights[1]
    }).map((block) => block.index)
  }
  function adjustBlockEdge(block: TimingBlock, edge: 'start' | 'end', delta: number): void {
    const range = characterRange(block)
    if (!range || !editable) return
    choose(block.index, false)
    onChange(edge === 'start' ? resizeBlock(block, range[0] + delta, range[1], duration) : resizeBlock(block, range[0], range[1] + delta, duration))
  }
  function changeBoundary(block: TimingBlock, index: number, edge: 'start' | 'end', at: number, gesture?: string): number {
    if (!editable) return block.chars[index][edge]
    const chars = moveBoundary(block.chars, index, edge, at, 0, duration)
    onChange({ ...block, chars, show: Math.min(block.show, chars[0]?.start ?? block.show), hide: Math.max(block.hide, chars.at(-1)?.end ?? block.hide) }, gesture)
    return chars[index][edge]
  }
  function nextGesture(): string { gestures.current += 1; return `timeline-${gestures.current}` }
  function revealFocused(event: FocusEvent<HTMLElement>, range: [number, number]): void {
    if (event.currentTarget.matches(':focus-visible')) syllableBar.reveal(range)
  }
  function syllableTimeAt(clientX: number): number | null {
    const rect = track.current?.getBoundingClientRect()
    return rect?.width ? syllableView[0] + (clientX - rect.left) / rect.width * syllableSpan : null
  }
  function moveGroupBy(block: TimingBlock, delta: number): void {
    choose(block.index, false)
    onChange(grouped(block.index) ? moveBlocks(blocks.filter((item) => group.has(item.index)), delta, duration) : moveBlock(block, delta, duration))
  }
  function beginChar(event: PointerEvent<HTMLElement>, block: TimingBlock, index: number): void {
    if (charDrag.current) return
    event.preventDefault(); event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId); syllableBar.hold()
    const inside = picked !== null && index >= picked.first && index <= picked.last
    let range: CharSelection
    if (event.shiftKey && picked) range = { block: block.index, first: Math.min(picked.anchor, index), last: Math.max(picked.anchor, index), anchor: picked.anchor }
    else if (inside && picked) range = picked
    else range = { block: block.index, first: index, last: index, anchor: index }
    setCharSelection(range); setNotice(null)
    charDrag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, block, first: range.first, last: range.last, index, collapse: inside && !event.shiftKey && range.first !== range.last, dragged: false, gesture: nextGesture() }
  }
  function moveChar(event: PointerPosition): void {
    const state = charDrag.current
    const rect = track.current?.getBoundingClientRect()
    if (!state || state.pointer !== event.pointerId || !rect?.width || !editable) return
    if (!state.dragged && Math.hypot(event.clientX - state.x, event.clientY - state.y) <= 3) return
    state.dragged = true
    onChange(moveCharacters(state.block, state.first, state.last, (event.clientX - state.x) / rect.width * syllableSpan, duration), state.gesture)
  }
  function endChar(event: PointerPosition): void {
    const state = charDrag.current
    if (!state || state.pointer !== event.pointerId) return
    moveChar(event)
    if (!state.dragged && state.collapse) setCharSelection({ block: state.block.index, first: state.index, last: state.index, anchor: state.index })
    charDrag.current = null
  }
  function updateBand(next: Band, block: TimingBlock): void {
    setBand(next)
    const [from, to] = next.from <= next.to ? [next.from, next.to] : [next.to, next.from]
    const hits = block.chars.map((char, index) => char.end > from && char.start < to ? index : -1).filter((index) => index >= 0)
    setCharSelection(hits.length ? { block: block.index, first: hits[0], last: hits[hits.length - 1], anchor: hits[0] } : null)
  }
  function distribute(): void {
    if (!selectedBlock || !editable) return
    const next = distributeCharacters(selectedBlock, picked?.first ?? 0, picked?.last ?? selectedBlock.chars.length - 1)
    if (!next) { setNotice({ block: selectedBlock.index, text: '음절마다 20ms보다 짧아져 균등 분배할 수 없습니다.' }); return }
    setNotice(null); onChange(next)
  }
  const trackSize = detailTrackSize(fill, detailHeight, compact)
  const syllableRow = SYLLABLE_ROW[compact]
  const distributeDescription = picked ? PICKED_DISTRIBUTE : DISTRIBUTE.description
  const distributeReason = !selectedBlock ? null : !editable ? '저장하는 중에는 바꿀 수 없습니다.' : picked ? picked.last <= picked.first ? '음절을 두 개 이상 골라 주세요.' : null : selectedBlock.chars.length < 2 ? '음절이 두 개 이상인 블록만 나눌 수 있습니다.' : null
  const distributeTool = <IconAction {...DISTRIBUTE} compact label={picked && picked.last > picked.first ? `균등 분배(음절 ${picked.last - picked.first + 1}개)` : DISTRIBUTE.label} description={distributeDescription} disabled={distributeReason !== null} reason={distributeReason && explain(distributeDescription, distributeReason)} onClick={distribute} />
  const zoomTools = (dense: boolean) => Object.values(SYLLABLE_TOOLS).map(({ factor, ...tool }) => <IconAction key={tool.icon} {...tool} compact={!dense} dense={dense} disabled={!selectedRange} reason={selectedRange ? null : '글자가 없는 블록입니다.'} onClick={() => syllableBar.zoomBy(factor)} />)
  const beside = (count: number, reservedRight: number) => selectedBlock ? besideRange(selectedRange ?? [selectedBlock.show, selectedBlock.hide], syllableView, width, FLOATING_TOOL_WIDTH * count, FLOATING_TOOL_GAP, reservedRight) : null
  const besideWithZoom = beside(1 + Object.keys(SYLLABLE_TOOLS).length, 0)
  const floatingLeft = besideWithZoom ?? beside(1, compact === 'short' ? SYLLABLE_TOOLS_WIDTH : 0)
  return <section className={`flex shrink-0 flex-col gap-1 bg-surface px-3 py-2 ${fill ? 'grow' : ''}`} aria-label="타임라인" onKeyDown={(event) => { if (pitching) pitchEditor.removeKey(event) }} onKeyDownCapture={(event) => { if (event.key !== 'Escape') return; if (pitching) pitchEditor.escape(event); else if (marquee) { event.stopPropagation(); setMarquee(null) } else if (!drag.current && (group.size || charSelection)) { event.stopPropagation(); setGroup(new Set()); setCharSelection(null) } }}>
    <div className="flex shrink-0 flex-wrap items-center gap-1 text-xs"><strong className="mr-2">타임라인</strong>
      <TrackSwitch mode={pitching ? 'pitch' : 'lyrics'} lock={pitch.lock} onChange={changeTrack} />
      <IconAction {...TOOLS.zoomIn} onClick={() => zoom(1 / 2)} />
      <IconAction {...TOOLS.zoomOut} onClick={() => zoom(2)} />
      <IconAction {...TOOLS.fitBlock} disabled={!selectedBlock} reason={selectedBlock ? null : explain(TOOLS.fitBlock.description, '먼저 블록을 선택해 주세요.')} onClick={() => { const range = selectedBlock && characterRange(selectedBlock); if (range) { const length = Math.max(2, (range[1] - range[0]) * 1.3); setView(windowAt((range[0] + range[1] - length) / 2, length, duration)) } }} />
      <IconAction {...TOOLS.fitSong} onClick={() => setView([0, duration])} />
      {pitching ? <PitchTools editor={pitchEditor} position={position} duration={duration} /> : <IconAction {...SNAP} pressed={snap} onClick={() => onSnapChange(!snap)} />}
      {!pitching && group.size > 1 && <TruncatedText role="status" text={`블록 ${group.size}개 선택됨`} className="flex-1 text-slate-600" />}
      {waveError && <span role="status" className="text-rose-700">{waveError}</span>}
      {laneError && <TruncatedText role="status" text={laneError} className="text-rose-700" />}
      {pitch.error && <TruncatedText role="status" text={pitch.error} className="text-rose-700" />}
      {!pitching && notice && notice.block === selected && <TruncatedText role="status" text={notice.text} className="flex-1 text-right text-rose-700" />}
      {!pitching && selectedBlock && floatingLeft === null && <div data-floating-tool="distribute" data-floating-place="toolbar" className={`ml-auto ${FLOATING_TOOL_CHIP}`}>{distributeTool}</div>}
    </div>
    <div className="flex shrink-0 gap-2">
      <LaneHeads {...mutes} />
      <div ref={map} className="relative min-w-0 flex-1 overflow-hidden rounded border border-slate-200 bg-slate-100" aria-label="곡 전체 미니맵" onPointerDown={(event) => { if (event.target !== event.currentTarget) return; const rect = event.currentTarget.getBoundingClientRect(); if (rect.width) setView(windowAt((event.clientX - rect.left) / rect.width * duration - span / 2, span, duration)) }}>
        {LANES.map(({ name }, index) => <div key={name} data-lane={name} data-muted={mutes.muted[name] || undefined} className={`pointer-events-none absolute inset-x-0 h-1/3 ${index ? 'border-t border-slate-200' : ''}`} style={{ top: `${index / LANES.length * 100}%` }}><div className={`relative h-full ${mutes.muted[name] ? 'opacity-40' : ''}`}><WaveCanvas wave={lanes[name]} height={24} /></div></div>)}
        {blocks.map((block) => { const range = characterRange(block); const level = levelFor(block.index); return range && <div key={block.index} data-minimap-index={block.index} data-problem-level={level} className={`pointer-events-none absolute bottom-0 ${level ? 'h-2' : 'h-1'} ${level === 'error' ? 'bg-rose-700' : level === 'warning' ? 'bg-amber-600' : 'bg-brand-500/60'} ${resetIndices.has(block.index) ? 'border border-dashed opacity-40' : ''}`} style={{ left: `${mapPercent(range[0])}%`, width: `${mapPercent(range[1] - range[0])}%` }} /> })}
        <div className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-rose-600" style={{ left: `${mapPercent(position)}%` }} />
        <div role="group" aria-label="보는 구간" className="absolute inset-y-0 border-2 border-brand-600 bg-brand-300/20" style={{ left: `${mapPercent(view[0])}%`, width: `${mapPercent(span)}%` }} onPointerDown={(event) => beginMap(event, 'move')} onPointerMove={moveMap} onPointerUp={() => { mapDrag.current = null }} onPointerCancel={() => { mapDrag.current = null }}>
          {(['start', 'end'] as const).map((edge) => <UnstyledButton key={edge} focusRing="inset" aria-label={`보는 구간 ${edge === 'start' ? '시작' : '끝'} 조절`} className={`absolute inset-y-0 w-3 cursor-ew-resize bg-brand-600/60 ${edge === 'start' ? '-left-1' : '-right-1'}`} onPointerDown={(event) => beginMap(event, edge)} onPointerMove={moveMap} onPointerUp={() => { mapDrag.current = null }} onPointerCancel={() => { mapDrag.current = null }} onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); adjustMapEdge(edge, (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.1 : 0.5)) } }} />)}
        </div>
      </div>
    </div>
    <div className="flex shrink-0 justify-between text-xs text-slate-500"><span>{formatTime(view[0])}</span><span>{formatTime((view[0] + view[1]) / 2)}</span><span>{formatTime(view[1])}</span></div>
    <div data-detail-size className={`relative ${trackSize.className}`} style={trackSize.style}>
    <div ref={track} role="group" tabIndex={-1} className={`absolute inset-x-0 top-0 ${pitching && selectedBlock ? syllableRow.covered : 'bottom-0'} touch-none select-none overflow-hidden rounded outline-none border border-slate-200 bg-slate-50`} aria-label="상세 타임라인" onPointerDown={beginMarquee} onPointerMove={moveMarquee} onPointerUp={endMarquee} onPointerCancel={() => setMarquee(null)} onLostPointerCapture={() => setMarquee(null)} onDoubleClick={(event) => { if (pitching) return; const rect = event.currentTarget.getBoundingClientRect(); if (rect.width) onSeek(Math.max(0, Math.min(duration, view[0] + (event.clientX - rect.left) / rect.width * span))) }}>
      {pitching ? <PitchTrack editor={pitchEditor} blocks={blocks} view={view} width={width} duration={duration} silent={!stopped} nextGesture={nextGesture} onReveal={(range) => setView((current) => revealRange(current, range, duration))} /> : <>
      <div className="pointer-events-none absolute inset-x-0 top-[38%] h-[24%]"><WaveCanvas wave={detail} height={48} /></div>
      <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-slate-200" />
      {visibleBlocks.map((block) => {
        const range = characterRange(block)!
        const place = rows.get(block.index)!
        const problemLevel = levelFor(block.index)
        const color = problemLevel === 'error' ? 'border-rose-700 bg-rose-200' : problemLevel === 'warning' ? 'border-amber-600 bg-amber-100' : 'border-brand-500 bg-brand-100'
        const restoring = resetIndices.has(block.index)
        const note = `${restoring ? ' · 저장하면 자동값으로 돌아갑니다' : ''}${issuesFor(block.index).map((issue) => ` · ${issue.message}`).join('')}`
        return <div key={block.index} data-reset-pending={restoring || undefined} data-problem-level={problemLevel} className={`absolute grid grid-cols-1 grid-rows-1 border ${color} ${restoring ? 'border-dashed opacity-50' : ''} ${block.index === selected ? 'ring-2 ring-brand-800' : grouped(block.index) || marquee?.dragged && group.has(block.index) ? 'ring-2 ring-brand-400' : ''}`} data-grouped={grouped(block.index) || undefined} style={{ left: `${percent(range[0])}%`, width: `${Math.max(0.2, (range[1] - range[0]) / span * 100)}%`, ...blockStyle(block.index, place) }}>
          <Tooltip content={blockHeld ? null : <span className="[overflow-wrap:anywhere]">{block.text}{note}</span>} delayMs={500}><UnstyledButton ref={(element) => { blockRefs.current[block.index] = element }} aria-label={`${block.index + 1}번째 블록 ${block.text} ${formatTime(range[0])}부터 ${formatTime(range[1])}까지${note}`} aria-pressed={block.index === selected || grouped(block.index)} className={`block h-full w-full touch-none cursor-grab overflow-hidden truncate px-3 text-left focus-visible:ring-offset-2 ${place.crowded ? 'text-[10px] leading-none rpg:text-[16px]' : 'text-xs'}`} onClick={(event) => { if (event.detail === 0) choose(block.index, true) }} onPointerDown={(event) => beginBlock(event, block, 'move')} onPointerMove={localMove} onPointerUp={endPointer} onPointerCancel={cancelPointer} onKeyDown={(event) => { if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return; event.preventDefault(); if (editable) moveGroupBy(block, (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.01 : 0.05)) }}>{block.index + 1}. {block.text}{restoring ? ' · 자동값 복원 예정' : ''}</UnstyledButton></Tooltip>
          {(['start', 'end'] as const).map((edge) => <UnstyledButton key={edge} disabled={!editable} aria-label={`${block.index + 1}번째 블록 ${edge === 'start' ? '시작' : '끝'} 늘이기`} className={`absolute inset-y-0 w-2 max-w-[25%] touch-none bg-brand-700/60 focus-visible:ring-offset-2 ${grouped(block.index) ? 'cursor-grab' : 'cursor-ew-resize'} ${edge === 'start' ? 'left-0' : 'right-0'}`} onPointerDown={(event) => beginBlock(event, block, edge)} onPointerMove={localMove} onPointerUp={endPointer} onPointerCancel={cancelPointer} onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); adjustBlockEdge(block, edge, (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.01 : 0.05)) } }} />)}
        </div>
      })}
      {!blocks.length && <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm" role="status">{emptyState === 'no-lyrics' ? <Button disabled={busy} onClick={onAddLyrics}>가사 넣기</Button> : emptyState === 'needs-alignment' ? <><span>정렬이 필요합니다.</span><Button size="small" variant="secondary" appearance="outlined" onClick={onShowLyrics}>가사 탭 열기</Button></> : emptyState === 'loading' ? '타이밍을 불러오는 중…' : emptyState === 'error' ? '타이밍을 불러오지 못했습니다.' : '정렬된 블록이 없습니다. 가사 탭에서 확인해 주세요.'}</div>}
      {marquee?.dragged && <div data-marquee className="pointer-events-none absolute z-10 border border-brand-600 bg-brand-400/20" style={marqueeStyle(marquee)} />}
      {snapLine !== null && <div data-snap-line className="pointer-events-none absolute inset-y-0 z-10 w-px bg-brand-800" style={{ left: `${percent(snapLine)}%` }} />}
      </>}
      {position >= view[0] && position <= view[1] && <div className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-rose-600" style={{ left: `${percent(position)}%` }} />}
    </div>
    </div>
    {pitching && selectedBlock && <div data-syllable-room aria-hidden="true" className={`shrink-0 ${syllableRow.height}`} />}
    {!pitching && selectedBlock && <div className="group relative shrink-0">
      <div ref={syllables} className={`relative ${syllableRow.height} touch-none overflow-clip rounded bg-brand-50`} aria-label="선택 블록 글자 경계"
      onPointerDown={(event) => { if (event.target !== event.currentTarget) return; const at = syllableTimeAt(event.clientX); if (at === null) return; event.currentTarget.setPointerCapture(event.pointerId); updateBand({ pointer: event.pointerId, from: at, to: at }, selectedBlock) }}
      onPointerMove={(event) => { if (!band || band.pointer !== event.pointerId) return; const at = syllableTimeAt(event.clientX); if (at !== null) updateBand({ ...band, to: at }, selectedBlock) }}
      onPointerUp={(event) => { if (band?.pointer !== event.pointerId) return; if (band.from === band.to) setCharSelection(null); setBand(null) }}
      onPointerCancel={() => setBand(null)} onLostPointerCapture={() => { setBand(null); syllableBar.release() }}>
      {besideWithZoom === null && <div role="group" aria-label="음절 줄 도구" className={`absolute bottom-1 right-1 z-10 flex opacity-0 group-hover:opacity-100 has-focus-visible:opacity-100 ${FLOATING_TOOL_CHIP}`} onMouseDown={(event) => event.preventDefault()}>
        {zoomTools(true)}
      </div>}
      {pitch.notes.length > 0 && <NoteCanvas notes={pitch.notes} view={syllableView} />}
      {band && <div className="pointer-events-none absolute inset-y-0 bg-brand-400/30" style={{ left: `${syllablePercent(Math.min(band.from, band.to))}%`, width: `${Math.abs(band.to - band.from) / syllableSpan * 100}%` }} />}
      {selectedBlock.chars.map((char, index) => { const chosen = picked !== null && index >= picked.first && index <= picked.last; return <div key={index} data-char-selected={chosen || undefined} className={`absolute inset-y-1 border text-center text-xs mix-blend-multiply ${chosen ? 'border-brand-800 bg-brand-300' : 'border-brand-400 bg-brand-100'}`} style={{ left: `${syllablePercent(char.start)}%`, width: `${Math.max(0, (char.end - char.start) / syllableSpan * 100)}%` }}>
        <UnstyledButton focusRing="inset" disabled={!editable} aria-label={`${index + 1}번째 글자 ${char.text} ${formatTime(char.start)}부터 ${formatTime(char.end)}까지`} aria-pressed={chosen} className="flex h-full w-full touch-none cursor-grab items-start justify-center overflow-hidden" onFocus={(event) => revealFocused(event, [char.start, char.end])} onPointerDown={(event) => beginChar(event, selectedBlock, index)} onPointerMove={moveChar} onPointerUp={endChar} onPointerCancel={() => { charDrag.current = null }} onLostPointerCapture={(event) => { if (charDrag.current?.pointer === event.pointerId) charDrag.current = null }} onKeyDown={(event) => { if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return; event.preventDefault(); const range = chosen && picked ? picked : { block: selectedBlock.index, first: index, last: index, anchor: index }; setCharSelection(range); const next = moveCharacters(selectedBlock, range.first, range.last, (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.01 : 0.05), duration); onChange(next); syllableBar.reveal([next.chars[index].start, next.chars[index].end]) }}>{char.text}</UnstyledButton>
        {(['start', 'end'] as const).map((edge) => <UnstyledButton key={edge} focusRing="inset" aria-label={`${index + 1}번째 글자 ${edge === 'start' ? '시작' : '끝'} 경계`} className={`absolute -inset-y-1 w-3 touch-none cursor-ew-resize rounded bg-brand-600/70 bg-clip-content px-[5px] hover:bg-clip-border ${edge === 'start' ? '-left-1.5' : '-right-1.5'}`} onFocus={(event) => revealFocused(event, [char[edge], char[edge]])} onPointerDown={(event) => { event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); syllableBar.hold(); boundaryGesture.current = nextGesture() }} onPointerMove={(event) => { if (!event.currentTarget.hasPointerCapture(event.pointerId)) return; const at = syllableTimeAt(event.clientX); if (at !== null) changeBoundary(selectedBlock, index, edge, at, boundaryGesture.current) }} onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const at = changeBoundary(selectedBlock, index, edge, char[edge] + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.01 : 0.05)); syllableBar.reveal([at, at]) } }} />)}</div> })}
    </div>
      {floatingLeft !== null && <div data-floating-tool="distribute" data-floating-place="beside" role={besideWithZoom === null ? undefined : 'group'} aria-label={besideWithZoom === null ? undefined : '음절 줄 도구'} className={`absolute top-1 z-20 flex ${FLOATING_TOOL_CHIP}`} style={{ left: floatingLeft }} onMouseDown={(event) => event.preventDefault()}>{distributeTool}{besideWithZoom !== null && zoomTools(false)}</div>}
    </div>}
  </section>
}
