import type { SongNotes, TimingBlock, VocalNote } from '@/lib/api'

export type NotesDraft = VocalNote[] | null | undefined
export type PitchRange = [low: number, high: number]
export type NoteEdge = 'start' | 'end'

export const MIN_NOTE = 0.05
export const NEW_NOTE = 0.3
export const OCTAVE = 12
const ROW_MARGIN = 3
const LEAST_SPREAD = 12
const MIDDLE_C = 60
const LOWEST = 1
const HIGHEST = 127
const EPSILON = 1e-6
const LABEL_GAP = 2

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value))

export function sameNotes(one: VocalNote[], other: VocalNote[]): boolean {
  return one === other || one.length === other.length && one.every((note, index) => note.every((value, part) => value === other[index][part]))
}

export function notesDraft(next: VocalNote[] | null, saved: SongNotes): NotesDraft {
  if (next === null) return saved.edited ? null : undefined
  return sameNotes(next, saved.notes) ? undefined : next
}

export function shownNotes(draft: NotesDraft, saved: SongNotes): VocalNote[] {
  return draft === undefined ? saved.notes : draft ?? saved.auto
}

export function pitchRange(notes: VocalNote[]): PitchRange {
  const heights = notes.length ? notes.map(([, , midi]) => midi) : [MIDDLE_C]
  const low = heights.reduce((least, midi) => Math.min(least, midi))
  const high = heights.reduce((most, midi) => Math.max(most, midi))
  const margin = Math.max(ROW_MARGIN, Math.ceil((LEAST_SPREAD - (high - low)) / 2))
  return [Math.max(LOWEST, low - margin), Math.min(HIGHEST, high + margin)]
}

export function rowBox(midi: number, [low, high]: PitchRange): { top: string; height: string } {
  const rows = high - low + 1
  return { top: `${(high - midi) / rows * 100}%`, height: `${100 / rows}%` }
}

export function midiAt(fraction: number, [low, high]: PitchRange): number {
  return clamp(high - Math.floor(fraction * (high - low + 1)), low, high)
}

export function semitonesMoved(pixels: number, height: number, [low, high]: PitchRange): number {
  return -Math.round(pixels / height * (high - low + 1)) || 0
}

export function dragAxis(across: number, down: number): 'time' | 'pitch' | null {
  if (Math.hypot(across, down) <= 3) return null
  return Math.abs(across) >= Math.abs(down) ? 'time' : 'pitch'
}

const songEnd = (notes: VocalNote[], duration: number): number => Math.max(duration, notes.at(-1)?.[1] ?? 0)

export function moveNotes(notes: VocalNote[], picked: ReadonlySet<number>, delta: number, duration: number): VocalNote[] {
  const floor = (index: number) => notes[index - 1]?.[1] ?? 0
  const ceiling = (index: number) => notes[index + 1]?.[0] ?? songEnd(notes, duration)
  let least = -Infinity
  let most = Infinity
  notes.forEach(([start, end], index) => {
    if (!picked.has(index)) return
    if (!picked.has(index - 1)) least = Math.max(least, Math.min(0, floor(index) - start))
    if (!picked.has(index + 1)) most = Math.min(most, Math.max(0, ceiling(index) - end))
  })
  const amount = clamp(delta, least, most)
  if (!Number.isFinite(amount) || amount === 0) return notes
  return notes.map((note, index): VocalNote => {
    if (!picked.has(index)) return note
    const [start, end, midi] = note
    return [
      picked.has(index - 1) ? start + amount : Math.max(floor(index), start + amount),
      picked.has(index + 1) ? end + amount : Math.min(ceiling(index), end + amount),
      midi
    ]
  })
}

export function transposeNotes(notes: VocalNote[], picked: ReadonlySet<number>, semitones: number, [low, high]: PitchRange = [LOWEST, HIGHEST]): VocalNote[] {
  const heights = notes.filter((_, index) => picked.has(index)).map(([, , midi]) => midi)
  if (!heights.length) return notes
  const amount = clamp(semitones, Math.min(0, low - Math.min(...heights)), Math.max(0, high - Math.max(...heights)))
  if (amount === 0) return notes
  return notes.map((note, index): VocalNote => picked.has(index) ? [note[0], note[1], note[2] + amount] : note)
}

function replaced(notes: VocalNote[], at: number, removed: number, ...added: VocalNote[]): VocalNote[] {
  return [...notes.slice(0, at), ...added, ...notes.slice(at + removed)]
}

export function resizeNote(notes: VocalNote[], index: number, edge: NoteEdge, time: number, duration: number): VocalNote[] {
  const [start, end, midi] = notes[index]
  const [low, high] = edge === 'start'
    ? [notes[index - 1]?.[1] ?? 0, end - MIN_NOTE]
    : [start + MIN_NOTE, notes[index + 1]?.[0] ?? songEnd(notes, duration)]
  if (!Number.isFinite(time) || low > high) return notes
  const at = clamp(time, low, high)
  if (at === (edge === 'start' ? start : end)) return notes
  return replaced(notes, index, 1, edge === 'start' ? [at, end, midi] : [start, at, midi])
}

export interface NotesEdit { notes: VocalNote[]; picked: number[] }

export function noteIndexAt(notes: VocalNote[], time: number): number {
  return notes.findIndex(([start, end]) => time >= start && time < end)
}

export function addNote(notes: VocalNote[], time: number, midi: number, duration: number): NotesEdit | null {
  if (noteIndexAt(notes, time) >= 0) return null
  const next = notes.findIndex(([start]) => start > time)
  const at = next < 0 ? notes.length : next
  const end = Math.min(time + NEW_NOTE, notes[at]?.[0] ?? duration)
  return end - time < MIN_NOTE - EPSILON ? null : { notes: replaced(notes, at, 0, [time, end, midi]), picked: [at] }
}

export function nearbyMidi(notes: VocalNote[], time: number): number {
  const distance = ([start, end]: VocalNote) => Math.max(start - time, time - end)
  return notes.length ? notes.reduce((nearest, note) => distance(note) < distance(nearest) ? note : nearest)[2] : MIDDLE_C
}

export function splitNote(notes: VocalNote[], picked: ReadonlySet<number>, time: number): NotesEdit | null {
  const index = noteIndexAt(notes, time)
  if (!picked.has(index)) return null
  const [start, end, midi] = notes[index]
  if (time - start < MIN_NOTE - EPSILON || end - time < MIN_NOTE - EPSILON) return null
  return { notes: replaced(notes, index, 1, [start, time, midi], [time, end, midi]), picked: [index + 1] }
}

export function mergeNotes(notes: VocalNote[], picked: ReadonlySet<number>): NotesEdit | null {
  const indices = [...picked].sort((left, right) => left - right)
  const first = indices[0]
  if (indices.length < 2 || indices.some((index, offset) => index !== first + offset)) return null
  const joined = indices.map((index) => notes[index])
  const longest = joined.reduce((most, note) => note[1] - note[0] > most[1] - most[0] ? note : most)
  return { notes: replaced(notes, first, joined.length, [joined[0][0], joined[joined.length - 1][1], longest[2]]), picked: [first] }
}

export function removeNotes(notes: VocalNote[], picked: ReadonlySet<number>): NotesEdit {
  return { notes: notes.filter((_, index) => !picked.has(index)), picked: [] }
}

export interface NoteArea { times: [number, number]; rows: [number, number] }

export function notesInside(notes: VocalNote[], { times, rows }: NoteArea, [low, high]: PitchRange): number[] {
  const count = high - low + 1
  return notes.flatMap(([start, end, midi], index) => {
    const top = (high - midi) / count
    return end > times[0] && start < times[1] && top + 1 / count > rows[0] && top < rows[1] ? [index] : []
  })
}

export interface SyllableLabel { text: string; start: number }

export function syllableLabels(blocks: TimingBlock[], view: [number, number], width: number, labelWidth: number): SyllableLabel[] {
  const perSecond = width / (view[1] - view[0])
  let taken = -Infinity
  return blocks.flatMap((block) => block.chars).filter(({ text, start, end }) => text.trim() && end > view[0] && start < view[1])
    .sort((left, right) => left.start - right.start)
    .flatMap(({ text, start }) => {
      const left = (start - view[0]) * perSecond
      if (left < taken) return []
      taken = left + text.length * labelWidth + LABEL_GAP
      return [{ text, start }]
    })
}
