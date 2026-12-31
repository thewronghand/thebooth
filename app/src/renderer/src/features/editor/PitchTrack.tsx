import { UnstyledButton } from '@thewrong/ui'
import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { currentLook } from '@/features/theme/theme'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { TimingBlock, VocalNote } from '@/lib/api'
import { noteName, pitchClass } from './live/scene'
import { repeatStart } from './live/noteGap'
import { REPEAT_GAP, SHARPS } from './noteLogic'
import { addNote, dragAxis, midiAt, moveNotes, notesInside, OCTAVE, pitchRange, resizeNote, rowBox, semitonesMoved, syllableLabels, transposeNotes, type NoteArea, type NoteEdge, type PitchRange } from './pitchLogic'
import { formatTime } from './timeFormat'
import type { NoteMarquee, PitchEditor } from './usePitchEditor'
import { usePitchSound } from './usePitchSound'

interface Props {
  editor: PitchEditor
  blocks: TimingBlock[]
  view: [number, number]
  width: number
  duration: number
  silent: boolean
  nextGesture: () => string
  onReveal: (range: [number, number]) => void
}

type PointerPosition = Pick<PointerEvent<HTMLElement>, 'pointerId' | 'clientX' | 'clientY'>
interface Drag {
  pointer: number
  x: number
  y: number
  index: number
  kind: 'move' | NoteEdge
  axis: 'time' | 'pitch' | null
  notes: VocalNote[]
  members: ReadonlySet<number>
  range: PitchRange
  sounded: number
  shift: boolean
  gesture: string
}

const ordered = (one: number, other: number): [number, number] => one <= other ? [one, other] : [other, one]
function barWidth(note: VocalNote, next: VocalNote | undefined, span: number): string {
  const whole = `${Math.max(0.2, (note[1] - note[0]) / span * 100)}%`
  const repeat = repeatStart(note, next)
  if (repeat === Infinity) return whole
  return `min(${whole}, max(${REPEAT_GAP}px, ${(repeat - note[0]) / span * 100}% - ${REPEAT_GAP}px))`
}

const EDGES = [{ edge: 'start', name: '시작', side: 'left-0' }, { edge: 'end', name: '끝', side: 'right-0' }] as const

export function PitchTrack({ editor, blocks, view, width, duration, silent, nextGesture, onReveal }: Props) {
  const { source, picked, marquee, setMarquee, select } = editor
  const { notes, editable, onChange } = source
  const roll = useRef<HTMLDivElement>(null)
  const rows = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [held, setHeld] = useState<PitchRange | null>(null)
  const sound = usePitchSound(source.semitones, silent)
  const fitted = useMemo(() => pitchRange(notes), [notes])
  const range = held ?? fitted
  const span = view[1] - view[0]
  const percent = (time: number) => (time - view[0]) / span * 100
  const labelWidth = currentLook().theme === 'rpg' ? 16 : 11
  const labels = useMemo(() => syllableLabels(blocks, view, width, labelWidth), [blocks, view, width, labelWidth])
  const heights = Array.from({ length: range[1] - range[0] + 1 }, (_, index) => range[0] + index)
  const chosen = marquee?.dragged ? new Set([...marquee.base, ...insideMarquee(marquee)]) : picked

  const release = useLatestRef(() => editor.hold(false))
  useAbortableEffect((signal) => { signal.addEventListener('abort', () => release.current()) }, [release])
  useApplyEffect(() => {
    const target = editor.takeFocus()
    if (!target) return
    const bar = target === 'picked' ? roll.current?.querySelector<HTMLElement>(`[data-note-index="${Math.min(...picked)}"] button`) : null
    ;(bar ?? roll.current)?.focus({ preventScroll: true })
  }, [editor, picked])

  function area({ from, at }: NoteMarquee): NoteArea {
    return { times: ordered(from.time, view[0] + at.across * span), rows: ordered(from.row, at.row) }
  }
  function insideMarquee(current: NoteMarquee): number[] { return notesInside(notes, area(current), range) }
  function membersOf(index: number): ReadonlySet<number> { return picked.has(index) ? picked : new Set([index]) }

  function beginNote(event: PointerEvent<HTMLElement>, index: number, kind: Drag['kind']): void {
    if (event.button || drag.current || marquee) return
    event.preventDefault(); event.stopPropagation()
    roll.current?.setPointerCapture(event.pointerId)
    event.currentTarget.focus({ preventScroll: true })
    const members = kind !== 'move' ? new Set([index]) : event.shiftKey ? new Set([...picked, index]) : membersOf(index)
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, index, kind, axis: null, notes, members, range, sounded: notes[index][2], shift: event.shiftKey, gesture: nextGesture() }
    editor.hold(true); select(members); setHeld(range); sound(notes[index][2])
  }
  function moveNote(event: PointerPosition): void {
    const state = drag.current
    const rect = rows.current?.getBoundingClientRect()
    if (!state || state.pointer !== event.pointerId || !rect?.width || !rect.height) return
    const across = event.clientX - state.x; const down = event.clientY - state.y
    state.axis ??= dragAxis(across, down)
    if (!state.axis || !editable) return
    const delta = across / rect.width * span
    if (state.kind !== 'move') {
      const [start, end] = state.notes[state.index]
      onChange(resizeNote(state.notes, state.index, state.kind, (state.kind === 'start' ? start : end) + delta, duration), state.gesture)
      return
    }
    if (state.axis === 'time') { onChange(moveNotes(state.notes, state.members, delta, duration), state.gesture); return }
    const next = transposeNotes(state.notes, state.members, semitonesMoved(down, rect.height, state.range), state.range)
    const midi = next[state.index][2]
    if (midi === state.sounded) return
    state.sounded = midi
    onChange(next, state.gesture); sound(midi)
  }
  function endNote(event: PointerPosition): void {
    const state = drag.current
    if (!state || state.pointer !== event.pointerId) return
    moveNote(event)
    if (!state.axis && !state.shift) select([state.index])
    cancel()
  }
  function cancel(): void { drag.current = null; editor.hold(false); setHeld(null); setMarquee(null) }

  function pointAt(event: Pick<PointerPosition, 'clientX' | 'clientY'>): NoteMarquee['at'] | null {
    const rect = rows.current?.getBoundingClientRect()
    if (!rect?.width || !rect.height) return null
    return { across: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), row: (event.clientY - rect.top) / rect.height }
  }
  function beginMarquee(event: PointerEvent<HTMLElement>): void {
    if (event.target !== event.currentTarget || event.button || drag.current || marquee) return
    const at = pointAt(event)
    if (!at) return
    event.currentTarget.setPointerCapture(event.pointerId)
    setMarquee({ pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY, from: { time: view[0] + at.across * span, row: at.row }, at, base: event.shiftKey ? [...picked] : [], dragged: false })
  }
  function stretched(event: PointerPosition): NoteMarquee | null {
    const at = pointAt(event)
    if (!at || !marquee || marquee.pointer !== event.pointerId) return null
    return { ...marquee, at, dragged: marquee.dragged || Math.hypot(event.clientX - marquee.clientX, event.clientY - marquee.clientY) > 3 }
  }
  function movePointer(event: PointerPosition): void {
    if (drag.current) { moveNote(event); return }
    const next = stretched(event)
    if (next?.dragged) setMarquee(next)
  }
  function endPointer(event: PointerPosition): void {
    if (drag.current) { endNote(event); return }
    const final = stretched(event)
    if (!final) return
    select([...final.base, ...(final.dragged ? insideMarquee(final) : [])])
    setMarquee(null)
  }
  function addAt(event: MouseEvent<HTMLElement>): void {
    const at = pointAt(event)
    if (event.target !== event.currentTarget || !at || at.row < 0 || at.row >= 1) return
    editor.apply(addNote(notes, view[0] + at.across * span, midiAt(at.row, range), duration))
  }
  function noteKey(event: KeyboardEvent<HTMLElement>, index: number): void {
    const members = membersOf(index)
    editor.removeKey(event, members)
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const semitones = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0
    const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!semitones && !direction) return
    event.preventDefault()
    if (!editable || editor.held()) return
    select(members)
    if (direction) {
      const moved = moveNotes(notes, members, direction * (event.shiftKey ? 0.01 : 0.05), duration)
      onChange(moved); onReveal([moved[index][0], moved[index][1]])
      return
    }
    const next = transposeNotes(notes, members, semitones * (event.shiftKey ? OCTAVE : 1))
    if (next === notes) return
    onChange(next); sound(next[index][2])
  }
  function edgeKey(event: KeyboardEvent<HTMLElement>, index: number, edge: NoteEdge): void {
    if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    if (!editable || editor.held()) return
    select([index])
    const part = edge === 'start' ? 0 : 1
    const resized = resizeNote(notes, index, edge, notes[index][part] + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.01 : 0.05), duration)
    const at = resized[index][part]
    onChange(resized); onReveal([at, at])
  }

  const box = marquee?.dragged ? area(marquee) : null
  return <div ref={roll} role="group" tabIndex={-1} aria-label="음정" className="absolute inset-0 outline-none" onPointerDown={beginMarquee} onPointerMove={movePointer} onPointerUp={endPointer} onPointerCancel={cancel} onLostPointerCapture={cancel} onDoubleClick={addAt}>
    <div ref={rows} className={`pointer-events-none absolute inset-x-0 top-0 ${blocks.length ? 'bottom-5' : 'bottom-0'}`}>
      {heights.filter((midi) => SHARPS.has(pitchClass(midi))).map((midi) => <div key={midi} data-sharp-row={midi} className="absolute inset-x-0 bg-slate-200/70" style={rowBox(midi, range)} />)}
      {heights.filter((midi) => pitchClass(midi) === 0).map((midi) => <div key={midi} data-octave={midi} aria-hidden="true" className="absolute inset-x-0 flex items-end border-b border-slate-300 pl-1 text-[10px] leading-none rpg:text-[16px] text-slate-500" style={rowBox(midi, range)}>{noteName(midi)}</div>)}
      {notes.map(([start, end, midi], index) => end > view[0] && start < view[1] && <div key={index} data-note-index={index} data-note-picked={chosen.has(index) || undefined} className={`pointer-events-auto absolute grid min-h-[3px] grid-cols-1 grid-rows-1 border ${chosen.has(index) ? 'border-brand-800 bg-brand-500 ring-2 ring-brand-800' : 'border-brand-500 bg-brand-300'}`} style={{ left: `${percent(start)}%`, width: barWidth(notes[index], notes[index + 1], span), ...rowBox(midi, range) }}>
        <UnstyledButton aria-label={`${index + 1}번째 음 ${noteName(midi)} ${formatTime(start)}부터 ${formatTime(end)}까지`} aria-pressed={chosen.has(index)} className="block h-full w-full touch-none cursor-grab" onClick={(event) => { if (event.detail === 0) select(event.shiftKey ? [...picked, index] : [index]) }} onPointerDown={(event) => beginNote(event, index, 'move')} onKeyDown={(event) => noteKey(event, index)} />
        {EDGES.map(({ edge, name, side }) => <UnstyledButton key={edge} disabled={!editable} tabIndex={chosen.has(index) ? 0 : -1} aria-label={`${index + 1}번째 음 ${name} 늘이기`} className={`absolute inset-y-0 w-2 max-w-[25%] touch-none cursor-ew-resize bg-brand-700/60 ${side}`} onPointerDown={(event) => beginNote(event, index, edge)} onKeyDown={(event) => edgeKey(event, index, edge)} />)}
      </div>)}
      {box && <div data-note-marquee className="absolute z-10 border border-brand-600 bg-brand-400/20" style={{ left: `${percent(box.times[0])}%`, width: `${(box.times[1] - box.times[0]) / span * 100}%`, top: `${box.rows[0] * 100}%`, height: `${(box.rows[1] - box.rows[0]) * 100}%` }} />}
    </div>
    {blocks.length > 0 && <div data-syllable-lane aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-5 overflow-hidden border-t border-slate-200 bg-surface text-[11px] leading-5 rpg:text-[16px] text-slate-600">
      {labels.map(({ text, start }) => <span key={start} className="absolute whitespace-nowrap" style={{ left: `${percent(start)}%` }}>{text}</span>)}
    </div>}
  </div>
}
