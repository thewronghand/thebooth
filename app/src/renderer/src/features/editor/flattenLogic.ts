import type { FlattenedNotes, FlattenRequest, TimingBlock, VocalNote } from '@/lib/api'
import { sameNotes } from './pitchLogic'

export type FlattenRanges = FlattenRequest['ranges']
export type FlattenLyrics = FlattenRequest['lyrics']
export interface FlattenTarget { notes: VocalNote[]; picked: ReadonlySet<number> }
export interface AppliedFlatten extends FlattenedNotes { ranges: FlattenRanges }

export function flattenLyrics(blocks: TimingBlock[]): FlattenLyrics {
  return blocks.filter(({ chars }) => chars.length > 0).map(({ text, chars }) => [text, chars.map(({ start }) => start)])
}

export function pickedRanges({ notes, picked }: FlattenTarget): FlattenRanges {
  if (!picked.size) return null
  const ranges: [number, number][] = []
  notes.forEach(([start, end], index) => {
    if (!picked.has(index)) return
    if (picked.has(index - 1)) ranges[ranges.length - 1][1] = end
    else ranges.push([start, end])
  })
  return ranges
}

export function sameTarget(one: FlattenTarget, other: FlattenTarget): boolean {
  return one.picked.size === other.picked.size && [...one.picked].every((index) => other.picked.has(index)) && sameNotes(one.notes, other.notes)
}

export function flattenRanges(target: FlattenTarget, applied: AppliedFlatten | null): FlattenRanges {
  if (applied && target.picked.size && sameTarget(target, { notes: applied.notes, picked: new Set(applied.picked) })) return applied.ranges
  return pickedRanges(target)
}
