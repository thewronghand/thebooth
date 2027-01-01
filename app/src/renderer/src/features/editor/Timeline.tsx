import { Button, TruncatedText } from '@thewrong/ui'
import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react'
import { IconAction } from '@/features/songs/IconAction'
import type { Api, TimingBlock, TimingProblem, Waveform } from '@/lib/api'
import { inMenu } from './editorKeys'
import { LaneHeads, type LaneMutes } from './LaneHeads'
import { minimap, useMinimap } from './minimap'
import { PitchTools } from './PitchTools'
import { PitchTrack } from './PitchTrack'
import { FLOATING_TOOL_CHIP, SYLLABLE_ROW, syllableRow, syllableTools } from './syllableRow'
import { formatTime } from './timeFormat'
import { timelineBlocks } from './timelineBlocks'
import { blockIssues, blockRows, characterRange, revealRange, windowAt, type Drafts } from './timelineLogic'
import { TrackSwitch, type TrackMode } from './TrackSwitch'
import { useBlockEdit } from './useBlockEdit'
import { useBlockGroup } from './useBlockGroup'
import { useDetailTrack, useDetailView, useFollowView } from './useDetailView'
import { useLaneWave } from './useLaneWave'
import { usePitchEditor, type PitchSource } from './usePitchEditor'
import { usePitchFlatten } from './usePitchFlatten'
import { useSyllableEdit } from './useSyllableEdit'
import { useSyllableView } from './useSyllableView'
import { WaveCanvas } from './WaveCanvas'

function detailTrackSize(fill: boolean, detailHeight: number | undefined, compact: 'normal' | 'short'): { className: string; style?: CSSProperties } {
  if (fill) return { className: 'min-h-20 flex-1' }
  if (detailHeight !== undefined) return { className: 'shrink-0', style: { height: detailHeight } }
  return { className: compact === 'short' ? 'h-20 shrink-0' : 'h-[clamp(112px,calc(var(--view-height)*0.2),220px)] shrink-0' }
}

const TOOLS = {
  zoomIn: { label: '확대', icon: 'zoomIn', description: '아래 상세 타임라인을 두 배로 확대합니다.' },
  zoomOut: { label: '축소', icon: 'zoomOut', description: '상세 타임라인을 두 배 넓은 구간으로 봅니다.' },
  fitBlock: { label: '블록에 맞춤', icon: 'fitBlock', description: '선택한 블록이 꽉 차게 상세 타임라인을 확대합니다.' },
  fitSong: { label: '곡 전체', icon: 'fitSong', description: '상세 타임라인에 곡 처음부터 끝까지 보이게 합니다.' }
} as const
const SNAP = { label: '클립', icon: 'snap', description: '블록을 끌 때 다른 블록의 양 끝이나 멈춰 있는 재생 위치에 붙입니다.' } as const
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
const FLATTEN_LOCKS: Partial<Record<EmptyTimeline, string>> = { loading: '가사 타이밍을 불러오는 중입니다.', error: '가사 타이밍을 불러오지 못해 음절을 나눌 수 없습니다.' }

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

function emptyMessage(state: EmptyTimeline, { busy, onAddLyrics, onShowLyrics }: Pick<Props, 'busy' | 'onAddLyrics' | 'onShowLyrics'>) {
  return <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm" role="status">{state === 'no-lyrics' ? <Button disabled={busy} onClick={onAddLyrics}>가사 넣기</Button> : state === 'needs-alignment' ? <><span>정렬이 필요합니다.</span><Button size="small" variant="secondary" appearance="outlined" onClick={onShowLyrics}>가사 탭 열기</Button></> : state === 'loading' ? '타이밍을 불러오는 중…' : state === 'error' ? '타이밍을 불러오지 못했습니다.' : '정렬된 블록이 없습니다. 가사 탭에서 확인해 주세요.'}</div>
}

export function Timeline({ api, songId, waveform, mutes, blocks, selected, selectionVersion, editable, busy, emptyState, resetIndices, drafts, compact, fill, problems, pitch, position, playing, detailHeight, reveal = 0, snap, stopped, onSnapChange, onSelect, onChange, onSeek, onAddLyrics, onShowLyrics }: Props) {
  const duration = waveform.duration
  const detail = useDetailView(duration)
  const { view, span, setView, percent } = detail
  const [mode, setMode] = useState<TrackMode>('lyrics')
  const pitching = mode === 'pitch' && pitch.lock === null
  const pitchEditor = usePitchEditor(pitch)
  const flatten = usePitchFlatten(pitchEditor, { api, songId, blocks, lock: FLATTEN_LOCKS[emptyState] ?? null, shown: pitch.shown && pitching })
  const mr = useLaneWave(api, songId, 'mr', waveform)
  const original = useLaneWave(api, songId, 'original', waveform)
  const laneError = [mr.error, original.error].filter(Boolean).join(' ')
  const trackRef = useRef<HTMLDivElement>(null)
  const buttonsRef = useRef<Record<number, HTMLButtonElement | null>>({})
  const gestures = useRef(0)
  function nextGesture(): string { gestures.current += 1; return `timeline-${gestures.current}` }
  function choose(index: number, openInspector: boolean): void {
    onSelect(index, openInspector)
    if (openInspector) buttonsRef.current[index]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }
  const selectedBlock = blocks.find((block) => block.index === selected)
  const selectedRange = selectedBlock ? characterRange(selectedBlock) : null
  const rows = useMemo(() => blockRows(blocks), [blocks])
  const visibleBlocks = blocks.filter((block) => { const range = characterRange(block); return range && range[1] >= view[0] && range[0] <= view[1] })
  const issues = blockIssues(blocks, drafts, problems)
  const group = useBlockGroup({ track: trackRef, blocks, visibleBlocks, rows, selected, choose }, detail)
  const { marquee } = group
  useFollowView(detail, { block: selectedBlock, selectionVersion, reveal, position, following: playing && !marquee.active && !pitchEditor.marquee })
  const syllableBar = useSyllableView({ timeline: view, moveTimeline: setView, block: pitching ? null : selectedBlock?.index ?? null, range: selectedRange, duration })
  const syllables = useSyllableEdit({ track: trackRef, block: selectedBlock, editable, duration, onChange, nextGesture }, syllableBar)
  const edit = useBlockEdit({ track: trackRef, blocks, editable, snapTo: { blocks: snap, position: stopped ? position : null }, choose, onChange, nextGesture }, group, detail)
  const { width, wave, error: waveError } = useDetailTrack(api, songId, trackRef, detail)
  const map = useMinimap(detail)

  function changeTrack(next: TrackMode, byPointer: boolean): void {
    setMode(next)
    if (!byPointer) return
    if (next === 'pitch') pitchEditor.requestFocus('roll')
    else trackRef.current?.focus({ preventScroll: true })
  }
  function escape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || inMenu(event.target)) return
    if (pitching) pitchEditor.escape(event)
    else if (marquee.active) { event.stopPropagation(); marquee.cancel() }
    else if (!edit.dragging() && (group.group.size || syllables.selected)) { event.stopPropagation(); group.clear(); syllables.clear() }
  }
  function fitBlock(): void {
    if (!selectedRange) return
    const length = Math.max(2, (selectedRange[1] - selectedRange[0]) * 1.3)
    setView(windowAt((selectedRange[0] + selectedRange[1] - length) / 2, length, duration))
  }
  function seekTo(event: MouseEvent<HTMLElement>): void {
    if (pitching) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width) onSeek(Math.max(0, Math.min(duration, view[0] + (event.clientX - rect.left) / rect.width * span)))
  }
  const trackSize = detailTrackSize(fill, detailHeight, compact)
  const row = { compact, width, editable }
  const tools = selectedBlock ? syllableTools(selectedBlock, syllables, syllableBar, row) : null
  return <section className={`flex shrink-0 flex-col gap-1 bg-surface px-3 py-2 ${fill ? 'grow' : ''}`} aria-label="타임라인" onKeyDown={(event) => { if (pitching && !inMenu(event.target)) pitchEditor.removeKey(event) }} onKeyDownCapture={escape}>
    <div className="flex shrink-0 flex-wrap items-center gap-1 text-xs"><strong className="mr-2">타임라인</strong>
      <TrackSwitch mode={pitching ? 'pitch' : 'lyrics'} lock={pitch.lock} onChange={changeTrack} />
      <IconAction {...TOOLS.zoomIn} onClick={() => detail.zoom(1 / 2)} />
      <IconAction {...TOOLS.zoomOut} onClick={() => detail.zoom(2)} />
      <IconAction {...TOOLS.fitBlock} disabled={!selectedBlock} reason={selectedBlock ? null : explain(TOOLS.fitBlock.description, '먼저 블록을 선택해 주세요.')} onClick={fitBlock} />
      <IconAction {...TOOLS.fitSong} onClick={() => setView([0, duration])} />
      {pitching ? <PitchTools editor={pitchEditor} flatten={flatten} position={position} duration={duration} /> : <IconAction {...SNAP} pressed={snap} onClick={() => onSnapChange(!snap)} />}
      {!pitching && group.group.size > 1 && <TruncatedText role="status" className="flex-1 text-slate-600">{`블록 ${group.group.size}개 선택됨`}</TruncatedText>}
      {waveError && <span role="status" className="text-rose-700">{waveError}</span>}
      {laneError && <TruncatedText role="status" className="text-rose-700">{laneError}</TruncatedText>}
      {pitch.error && <TruncatedText role="status" className="text-rose-700">{pitch.error}</TruncatedText>}
      {!pitching && syllables.notice && syllables.notice.block === selected && <TruncatedText role="status" className="flex-1 text-right text-rose-700">{syllables.notice.text}</TruncatedText>}
      {!pitching && tools && tools.left === null && <div data-floating-tool="distribute" data-floating-place="toolbar" className={`ml-auto ${FLOATING_TOOL_CHIP}`}>{tools.distribute}</div>}
    </div>
    <div className="flex shrink-0 gap-2">
      <LaneHeads {...mutes} />
      {minimap(map, detail, { lanes: { vocals: waveform, mr: mr.wave, original: original.wave }, mutes, blocks, issues, resetIndices, position })}
    </div>
    <div className="flex shrink-0 justify-between text-xs text-slate-500"><span>{formatTime(view[0])}</span><span>{formatTime((view[0] + view[1]) / 2)}</span><span>{formatTime(view[1])}</span></div>
    <div data-detail-size className={`relative ${trackSize.className}`} style={trackSize.style}>
    <div ref={trackRef} role="group" tabIndex={-1} className={`absolute inset-x-0 top-0 ${pitching && selectedBlock ? SYLLABLE_ROW[compact].covered : 'bottom-0'} touch-none select-none overflow-hidden rounded outline-none border border-slate-200 bg-slate-50`} aria-label="상세 타임라인" onPointerDown={(event) => { if (!edit.dragging()) marquee.begin(event) }} onPointerMove={marquee.move} onPointerUp={marquee.end} onPointerCancel={marquee.cancel} onLostPointerCapture={marquee.cancel} onDoubleClick={seekTo}>
      {pitching ? <PitchTrack editor={pitchEditor} blocks={blocks} view={view} width={width} duration={duration} silent={!stopped} nextGesture={nextGesture} onReveal={(range) => setView((current) => revealRange(current, range, duration))} /> : <>
      <div className="pointer-events-none absolute inset-x-0 top-[38%] h-[24%]"><WaveCanvas wave={wave} height={48} /></div>
      <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-slate-200" />
      {timelineBlocks({ blocks: visibleBlocks, rows, selected, editable, issues, resetIndices, buttonsRef, choose }, edit, group, detail)}
      {!blocks.length && emptyMessage(emptyState, { busy, onAddLyrics, onShowLyrics })}
      {marquee.box && <div data-marquee className="pointer-events-none absolute z-10 border border-brand-600 bg-brand-400/20" style={marquee.box} />}
      {edit.snapLine !== null && <div data-snap-line className="pointer-events-none absolute inset-y-0 z-10 w-px bg-brand-800" style={{ left: `${percent(edit.snapLine)}%` }} />}
      </>}
      {position >= view[0] && position <= view[1] && <div className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-(--color-playhead)" style={{ left: `${percent(position)}%` }} />}
    </div>
    </div>
    {pitching && selectedBlock && <div data-syllable-room aria-hidden="true" className={`shrink-0 ${SYLLABLE_ROW[compact].height}`} />}
    {!pitching && selectedBlock && tools && syllableRow({ block: selectedBlock, notes: pitch.notes, tools }, syllables, syllableBar, row)}
  </section>
}
