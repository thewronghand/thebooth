import { useRef, useState, type KeyboardEvent } from 'react'
import { useUnmount } from '@/hooks/useUnmount'
import type { VocalNote } from '@/lib/api'
import { removeNotes, type NotesEdit } from './pitchLogic'

export interface PitchSource {
  notes: VocalNote[]
  edited: boolean
  editable: boolean
  shown: boolean
  lock: string | null
  error: string | null
  semitones: number
  onChange: (next: VocalNote[] | null, gesture?: string) => void
  onHold: (held: boolean) => void
  onReport: (message: string | null) => void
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

type FocusTarget = 'picked' | 'roll'

export interface PitchEditor {
  source: PitchSource
  picked: ReadonlySet<number>
  marquee: NoteMarquee | null
  setMarquee: (marquee: NoteMarquee | null) => void
  select: (indices: Iterable<number>) => void
  apply: (edit: NotesEdit | null) => void
  restore: () => void
  held: () => boolean
  hold: (held: boolean) => void
  requestFocus: (target: FocusTarget) => void
  takeFocus: () => FocusTarget | null
  escape: (event: KeyboardEvent) => void
  removeKey: (event: KeyboardEvent, picked?: ReadonlySet<number>) => void
}

const NONE: ReadonlySet<number> = new Set()

export function usePitchEditor(source: PitchSource): PitchEditor {
  const [selection, setSelection] = useState({ count: 0, picked: NONE })
  const [marquee, setMarquee] = useState<NoteMarquee | null>(null)
  const holding = useRef(false)
  const focusDue = useRef<FocusTarget | null>(null)
  const { notes, editable } = source
  useUnmount(() => { if (holding.current) source.onHold(false) })
  const picked = selection.count === notes.length ? selection.picked : NONE
  function select(indices: Iterable<number>, count = notes.length): void { setSelection({ count, picked: new Set(indices) }) }
  function apply(edit: NotesEdit | null): void {
    if (!edit || !editable || holding.current) return
    focusDue.current = 'picked'
    select(edit.picked, edit.notes.length); source.onChange(edit.notes)
  }
  return {
    source, picked, marquee, setMarquee, apply,
    select: (indices) => select(indices),
    restore: () => { if (editable && !holding.current) { focusDue.current = 'picked'; select([]); source.onChange(null) } },
    held: () => holding.current,
    hold: (held) => { holding.current = held; source.onHold(held) },
    requestFocus: (target) => { focusDue.current = target },
    takeFocus: () => { const target = focusDue.current; focusDue.current = null; return target },
    escape: (event) => {
      if (holding.current) return
      if (marquee) { event.stopPropagation(); setMarquee(null) }
      else if (picked.size) { event.stopPropagation(); select([]) }
    },
    removeKey: (event, targets = picked) => {
      if ((event.key !== 'Delete' && event.key !== 'Backspace') || event.metaKey || event.ctrlKey || event.altKey || !targets.size) return
      event.preventDefault(); event.stopPropagation()
      apply(removeNotes(notes, targets))
    }
  }
}
