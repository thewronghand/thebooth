import { useRef, useState, type PointerEvent, type RefObject } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { TimingBlock } from '@/lib/api'
import { characterRange, moveBlock, moveBlocks, outerRange, resizeBlock, snapDelta, touching } from './timelineLogic'
import type { BlockGroup } from './useBlockGroup'
import type { DetailView, PointerPosition } from './useDetailView'

const SNAP_PIXELS = 8

type Drag = { pointer: number; x: number; y: number; block: TimingBlock; members: TimingBlock[]; kind: 'move' | 'start' | 'end'; dragged: boolean; shift: boolean; gesture: string }
interface Options {
  track: RefObject<HTMLDivElement | null>
  blocks: TimingBlock[]
  editable: boolean
  snapTo: { blocks: boolean; position: number | null }
  choose: (index: number, openInspector: boolean) => void
  onChange: (change: TimingBlock | TimingBlock[], gesture?: string) => void
  nextGesture: () => string
}

export function useBlockEdit({ track, blocks, editable, snapTo, choose, onChange, nextGesture }: Options, { group, grouped, clear, extend }: BlockGroup, { view, span, duration }: DetailView) {
  const drag = useRef<Drag | null>(null)
  const currentBlocks = useLatestRef(blocks)
  const releaseDragListeners = useRef<(() => void) | null>(null)
  const handledPointerEvents = useRef(new WeakSet<Event>())
  const [snapLine, setSnapLine] = useState<number | null>(null)
  const [held, setHeld] = useState(false)
  useAbortableEffect((signal) => { signal.addEventListener('abort', () => releaseDragListeners.current?.()) }, [])

  function leaveKeyboardFocus(pressed: HTMLElement): void {
    const element = track.current
    const active = element?.ownerDocument?.activeElement
    if (active && active !== pressed) element.focus({ preventScroll: true })
  }
  function begin(event: PointerEvent<HTMLElement>, block: TimingBlock, part: Drag['kind']): void {
    if (drag.current) return
    event.preventDefault(); event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId); leaveKeyboardFocus(event.currentTarget)
    const kind = grouped(block.index) ? 'move' : part
    const members = kind === 'move' && grouped(block.index) ? blocks.filter((item) => group.has(item.index)) : [block]
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, block, members, kind, dragged: false, shift: event.shiftKey, gesture: nextGesture() }
    setHeld(true)
    // 외부 제약: 브라우저가 포인터 캡처를 놓기 전에 해제할 수 있다.
    const fallbackMove = (next: globalThis.PointerEvent) => { if (!handledPointerEvents.current.has(next)) movePointer(next) }
    const fallbackEnd = (next: globalThis.PointerEvent) => end(next)
    const fallbackCancel = (next: globalThis.PointerEvent) => { if (drag.current?.pointer === next.pointerId) cancel() }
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
    if (!state.dragged) { state.dragged = true; state.members = latestBlocks(state.members); state.block = latestBlocks([state.block])[0]; if (state.members.length < 2 && group.size) clear(); if (editable) choose(state.block.index, false) }
    if (!editable) return
    const range = characterRange(state.block)
    if (!range) return
    const outer = outerRange(state.members) ?? range
    const edges = state.kind === 'move' ? [...range, ...outer] : [range[state.kind === 'start' ? 0 : 1]]
    const moving = new Set(state.members.map((member) => member.index))
    const targets = snapTo.blocks ? [...blocks.flatMap((other) => moving.has(other.index) ? [] : characterRange(other) ?? []), ...(snapTo.position === null ? [] : [snapTo.position])].filter((time) => time >= view[0] && time <= view[1]) : []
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
  function move(event: PointerEvent<HTMLElement>): void {
    if (event.nativeEvent) handledPointerEvents.current.add(event.nativeEvent)
    movePointer(event)
  }
  function end(event: PointerPosition): void {
    const state = drag.current
    if (!state || state.pointer !== event.pointerId) return
    movePointer(event)
    if (!state.dragged) {
      choose(state.block.index, true)
      if (state.shift && state.kind === 'move') extend(state.block.index)
      else if (group.size) clear()
    }
    cancel()
  }
  function cancel(): void { drag.current = null; setHeld(false); setSnapLine(null); releaseDragListeners.current?.() }
  function adjustEdge(block: TimingBlock, edge: 'start' | 'end', delta: number): void {
    const range = characterRange(block)
    if (!range || !editable) return
    choose(block.index, false)
    onChange(edge === 'start' ? resizeBlock(block, range[0] + delta, range[1], duration) : resizeBlock(block, range[0], range[1] + delta, duration))
  }
  function moveBy(block: TimingBlock, delta: number): void {
    choose(block.index, false)
    onChange(grouped(block.index) ? moveBlocks(blocks.filter((item) => group.has(item.index)), delta, duration) : moveBlock(block, delta, duration))
  }
  return { held, snapLine, dragging: () => drag.current !== null, begin, move, end, cancel, adjustEdge, moveBy }
}

export type BlockEdit = ReturnType<typeof useBlockEdit>
