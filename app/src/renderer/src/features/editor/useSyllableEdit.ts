import { useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import type { TimingBlock } from '@/lib/api'
import { distributeCharacters, moveBoundary, moveCharacters } from './timelineLogic'
import type { PointerPosition } from './useDetailView'
import type { SyllableView } from './useSyllableView'

type CharSelection = { block: number; first: number; last: number; anchor: number }
type CharDrag = { pointer: number; x: number; y: number; block: TimingBlock; first: number; last: number; index: number; collapse: boolean; dragged: boolean; gesture: string }
type Band = { pointer: number; from: number; to: number }
interface Options {
  track: RefObject<HTMLDivElement | null>
  block: TimingBlock | undefined
  editable: boolean
  duration: number
  onChange: (change: TimingBlock, gesture?: string) => void
  nextGesture: () => string
}

export function useSyllableEdit({ track, block, editable, duration, onChange, nextGesture }: Options, bar: SyllableView) {
  const charDrag = useRef<CharDrag | null>(null)
  const boundaryGesture = useRef('')
  const [charSelection, setCharSelection] = useState<CharSelection | null>(null)
  const [band, setBand] = useState<Band | null>(null)
  const [notice, setNotice] = useState<{ block: number; text: string } | null>(null)
  const picked = block && charSelection?.block === block.index && charSelection.last < block.chars.length ? charSelection : null
  const span = bar.view[1] - bar.view[0]

  function changeBoundary(block: TimingBlock, index: number, edge: 'start' | 'end', at: number, gesture?: string): number {
    if (!editable) return block.chars[index][edge]
    const chars = moveBoundary(block.chars, index, edge, at, 0, duration)
    onChange({ ...block, chars, show: Math.min(block.show, chars[0]?.start ?? block.show), hide: Math.max(block.hide, chars.at(-1)?.end ?? block.hide) }, gesture)
    return chars[index][edge]
  }
  function revealFocused(event: FocusEvent<HTMLElement>, range: [number, number]): void {
    if (event.currentTarget.matches(':focus-visible')) bar.reveal(range)
  }
  function timeAt(clientX: number): number | null {
    const rect = track.current?.getBoundingClientRect()
    return rect?.width ? bar.view[0] + (clientX - rect.left) / rect.width * span : null
  }
  function beginChar(event: PointerEvent<HTMLElement>, block: TimingBlock, index: number): void {
    if (charDrag.current) return
    event.preventDefault(); event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId); bar.hold()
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
    onChange(moveCharacters(state.block, state.first, state.last, (event.clientX - state.x) / rect.width * span, duration), state.gesture)
  }
  function endChar(event: PointerPosition): void {
    const state = charDrag.current
    if (!state || state.pointer !== event.pointerId) return
    moveChar(event)
    if (!state.dragged && state.collapse) setCharSelection({ block: state.block.index, first: state.index, last: state.index, anchor: state.index })
    charDrag.current = null
  }
  function loseChar(event: PointerPosition): void { if (charDrag.current?.pointer === event.pointerId) charDrag.current = null }
  function cancelChar(): void { charDrag.current = null }
  function charKey(event: KeyboardEvent<HTMLElement>, block: TimingBlock, index: number): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const chosen = picked !== null && index >= picked.first && index <= picked.last
    const range = chosen ? picked : { block: block.index, first: index, last: index, anchor: index }
    setCharSelection(range)
    const next = moveCharacters(block, range.first, range.last, (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.01 : 0.05), duration)
    onChange(next)
    bar.reveal([next.chars[index].start, next.chars[index].end])
  }
  function beginBoundary(event: PointerEvent<HTMLElement>): void {
    event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId)
    bar.hold(); boundaryGesture.current = nextGesture()
  }
  function moveBoundaryTo(event: PointerEvent<HTMLElement>, block: TimingBlock, index: number, edge: 'start' | 'end'): void {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const at = timeAt(event.clientX)
    if (at !== null) changeBoundary(block, index, edge, at, boundaryGesture.current)
  }
  function boundaryKey(event: KeyboardEvent<HTMLElement>, block: TimingBlock, index: number, edge: 'start' | 'end'): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const at = changeBoundary(block, index, edge, block.chars[index][edge] + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.01 : 0.05))
    bar.reveal([at, at])
  }
  function updateBand(next: Band, block: TimingBlock): void {
    setBand(next)
    const [from, to] = next.from <= next.to ? [next.from, next.to] : [next.to, next.from]
    const hits = block.chars.map((char, index) => char.end > from && char.start < to ? index : -1).filter((index) => index >= 0)
    setCharSelection(hits.length ? { block: block.index, first: hits[0], last: hits[hits.length - 1], anchor: hits[0] } : null)
  }
  function beginBand(event: PointerEvent<HTMLElement>, block: TimingBlock): void {
    if (event.target !== event.currentTarget) return
    const at = timeAt(event.clientX)
    if (at === null) return
    event.currentTarget.setPointerCapture(event.pointerId)
    updateBand({ pointer: event.pointerId, from: at, to: at }, block)
  }
  function moveBand(event: PointerPosition, block: TimingBlock): void {
    if (!band || band.pointer !== event.pointerId) return
    const at = timeAt(event.clientX)
    if (at !== null) updateBand({ ...band, to: at }, block)
  }
  function endBand(event: PointerPosition): void {
    if (band?.pointer !== event.pointerId) return
    if (band.from === band.to) setCharSelection(null)
    setBand(null)
  }
  function distribute(): void {
    if (!block || !editable) return
    const next = distributeCharacters(block, picked?.first ?? 0, picked?.last ?? block.chars.length - 1)
    if (!next) { setNotice({ block: block.index, text: '음절마다 20ms보다 짧아져 균등 분배할 수 없습니다.' }); return }
    setNotice(null); onChange(next)
  }
  return {
    picked, notice, distribute, revealFocused,
    selected: charSelection !== null, clear: () => setCharSelection(null),
    char: { begin: beginChar, move: moveChar, end: endChar, cancel: cancelChar, lose: loseChar, key: charKey },
    boundary: { begin: beginBoundary, move: moveBoundaryTo, key: boundaryKey },
    band: { range: band, begin: beginBand, move: moveBand, end: endBand, cancel: () => setBand(null) }
  }
}

export type SyllableEdit = ReturnType<typeof useSyllableEdit>
