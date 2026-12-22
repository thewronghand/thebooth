import { useState, type KeyboardEvent } from 'react'
import type { VocalNote } from '@/lib/api'
import { removeNotes, type NotesEdit } from './pitchLogic'

export interface PitchSource {
  notes: VocalNote[]
  edited: boolean
  editable: boolean
  lock: string | null
  error: string | null
  semitones: number
  onChange: (next: VocalNote[] | null, gesture?: string) => void
}

export interface NoteMarquee {
  pointer: number
  clientX: number
  clientY: number
  from: { time: number; row: number }
  at: { across: number; row: number }
  base: number[]
  dragged: boolean
}

export interface PitchEditor {
  source: PitchSource
  picked: ReadonlySet<number>
  marquee: NoteMarquee | null
  setMarquee: (marquee: NoteMarquee | null) => void
  select: (indices: Iterable<number>) => void
  apply: (edit: NotesEdit | null) => void
  restore: () => void
  escape: (event: KeyboardEvent) => void
  removeKey: (event: KeyboardEvent, picked?: ReadonlySet<number>) => boolean
}

const NONE: ReadonlySet<number> = new Set()

export function usePitchEditor(source: PitchSource): PitchEditor {
  const [selection, setSelection] = useState({ count: 0, picked: NONE })
  const [marquee, setMarquee] = useState<NoteMarquee | null>(null)
  const { notes, editable } = source
  const picked = selection.count === notes.length ? selection.picked : NONE
  function select(indices: Iterable<number>, count = notes.length): void { setSelection({ count, picked: new Set(indices) }) }
  function apply(edit: NotesEdit | null): void {
    if (!edit || !editable) return
    select(edit.picked, edit.notes.length); source.onChange(edit.notes)
  }
  return {
    source, picked, marquee, setMarquee, apply,
    select: (indices) => select(indices),
    restore: () => { if (editable) { select([]); source.onChange(null) } },
    escape: (event) => {
      if (marquee) { event.stopPropagation(); setMarquee(null) }
      else if (picked.size) { event.stopPropagation(); select([]) }
    },
    removeKey: (event, targets = picked) => {
      if ((event.key !== 'Delete' && event.key !== 'Backspace') || event.metaKey || event.ctrlKey || event.altKey || !targets.size) return false
      event.preventDefault(); event.stopPropagation()
      apply(removeNotes(notes, targets))
      return true
    }
  }
}
