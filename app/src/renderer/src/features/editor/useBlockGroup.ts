import { useState, type CSSProperties, type PointerEvent, type RefObject } from 'react'
import type { TimingBlock } from '@/lib/api'
import { blockSpan, characterRange, type BlockRow } from './timelineLogic'
import type { DetailView, PointerPosition } from './useDetailView'

type TrackPoint = { across: number; y: number; height: number }
type Marquee = { pointer: number; clientX: number; clientY: number; from: { time: number; y: number }; at: TrackPoint; base: number[]; dragged: boolean }
const ordered = (one: number, other: number): [number, number] => one <= other ? [one, other] : [other, one]
interface Options {
  track: RefObject<HTMLDivElement | null>
  blocks: TimingBlock[]
  visibleBlocks: TimingBlock[]
  rows: ReadonlyMap<number, BlockRow>
  selected: number | null
  choose: (index: number, openInspector: boolean) => void
}

export function useBlockGroup({ track, blocks, visibleBlocks, rows, selected, choose }: Options, { view, span, percent }: DetailView) {
  const [keptGroup, setGroup] = useState<ReadonlySet<number>>(() => new Set())
  const [marquee, setMarquee] = useState<Marquee | null>(null)
  const group = marquee?.dragged ? new Set([...marquee.base, ...blocksInside(marquee)]) : keptGroup
  const grouped = (index: number) => group.size > 1 && group.has(index)
  if (!marquee && keptGroup.size && (selected === null || !keptGroup.has(selected))) setGroup(new Set())

  function trackPoint(event: PointerPosition): TrackPoint | null {
    const element = track.current
    if (!element?.clientWidth) return null
    const { left, top } = element.getBoundingClientRect()
    return { across: Math.max(0, Math.min(1, (event.clientX - left - element.clientLeft) / element.clientWidth)), y: event.clientY - top - element.clientTop, height: element.clientHeight }
  }
  function begin(event: PointerEvent<HTMLElement>): void {
    if (event.target !== event.currentTarget || event.button || marquee) return
    const at = trackPoint(event)
    if (!at) return
    event.currentTarget.setPointerCapture(event.pointerId)
    setMarquee({ pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY, from: { time: view[0] + at.across * span, y: at.y }, at, base: event.shiftKey ? group.size ? [...group] : selected !== null ? [selected] : [] : [], dragged: false })
  }
  function stretch(event: PointerPosition): Marquee | null {
    const at = trackPoint(event)
    if (!at || !marquee || marquee.pointer !== event.pointerId) return null
    return { ...marquee, at, dragged: marquee.dragged || Math.hypot(event.clientX - marquee.clientX, event.clientY - marquee.clientY) > 3 }
  }
  function move(event: PointerPosition): void {
    const next = stretch(event)
    if (next?.dragged) setMarquee(next)
  }
  function end(event: PointerPosition): void {
    const final = stretch(event)
    if (!final) return
    const chosen = [...new Set([...final.base, ...(final.dragged ? blocksInside(final) : [])])].sort((left, right) => left - right)
    const lead = selected !== null && chosen.includes(selected) ? selected : visibleBlocks.find((block) => chosen.includes(block.index))?.index ?? chosen.at(0)
    if (final.dragged && lead !== undefined && lead !== selected) choose(lead, false)
    setMarquee(null); setGroup(new Set(chosen.length > 1 ? chosen : []))
  }
  function boxOf({ from, at }: Marquee): { times: [number, number]; heights: [number, number] } {
    return { times: ordered(from.time, view[0] + at.across * span), heights: ordered(from.y, at.y) }
  }
  function style(current: Marquee): CSSProperties {
    const { times, heights } = boxOf(current)
    return { left: `${percent(times[0])}%`, width: `${(times[1] - times[0]) / span * 100}%`, top: heights[0], height: heights[1] - heights[0] }
  }
  function blocksInside(current: Marquee): number[] {
    const { times, heights } = boxOf(current)
    return blocks.filter((block) => {
      const range = characterRange(block); const place = rows.get(block.index)
      if (!range || !place) return false
      const [top, bottom] = blockSpan(block.index, place, current.at.height)
      return range[1] > times[0] && range[0] < times[1] && bottom > heights[0] && top < heights[1]
    }).map((block) => block.index)
  }
  function cancel(): void { setMarquee(null) }
  function clear(): void { setGroup(new Set()) }
  function extend(index: number): void { setGroup(new Set([...(group.size ? group : selected !== null ? [selected] : []), index])) }
  return {
    group, grouped, clear, extend,
    marquee: { active: marquee !== null, box: marquee?.dragged ? style(marquee) : null, begin, move, end, cancel }
  }
}

export type BlockGroup = ReturnType<typeof useBlockGroup>
