import type { VocalNote } from '@/lib/api'
import { dividedEnd, repeatStart } from './live/noteGap'

const OUTLIER_SHARE = 0.01
const MIN_SEMITONES = 12
const PADDING = 1
const MIN_BAR_HEIGHT = 3
export const REPEAT_GAP = 2
export const SHARPS = new Set([1, 3, 6, 8, 10])

export type NoteRange = [low: number, high: number]
export interface Box { left: number; top: number; width: number; height: number }

function outermost(notes: VocalNote[], skipped: number): number {
  let seconds = 0
  return notes.find(([start, end]) => { seconds += end - start; return seconds > skipped })![2]
}

export function noteRange(notes: VocalNote[]): NoteRange | null {
  if (!notes.length) return null
  const skipped = notes.reduce((sum, [start, end]) => sum + end - start, 0) * OUTLIER_SHARE
  const rising = [...notes].sort((left, right) => left[2] - right[2])
  const low = outermost(rising, skipped) - PADDING
  const high = outermost(rising.reverse(), skipped) + PADDING
  const missing = Math.max(0, MIN_SEMITONES - (high - low)) / 2
  return [low - missing, high + missing]
}

function rowTop(midi: number, [low, high]: NoteRange, height: number): number {
  return (high - midi - 0.5) / (high - low) * height
}

export function sharpRows(range: NoteRange, width: number, height: number): Box[] {
  const rows: Box[] = []
  for (let midi = Math.floor(range[0]); midi <= Math.ceil(range[1]); midi += 1) {
    if (SHARPS.has(midi % 12)) rows.push({ left: 0, top: rowTop(midi, range, height), width, height: height / (range[1] - range[0]) })
  }
  return rows
}

export function noteBars(notes: VocalNote[], view: [number, number], range: NoteRange, width: number, height: number): Box[] {
  const perSecond = width / (view[1] - view[0])
  const row = height / (range[1] - range[0])
  const barHeight = Math.max(MIN_BAR_HEIGHT, row)
  return notes.flatMap((note, index) => {
    const [start, end, midi] = note
    if (end <= view[0] || start >= view[1]) return []
    const barWidth = dividedEnd(0, (end - start) * perSecond, (repeatStart(note, notes[index + 1]) - start) * perSecond, REPEAT_GAP, REPEAT_GAP)
    return [{
      left: (start - view[0]) * perSecond,
      top: Math.max(0, Math.min(height - barHeight, rowTop(midi, range, height) + (row - barHeight) / 2)),
      width: barWidth,
      height: barHeight
    }]
  })
}
