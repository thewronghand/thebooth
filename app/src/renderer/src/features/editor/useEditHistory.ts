import { useRef, useState } from 'react'
import { sameNotes, type NotesDraft } from './pitchLogic'
import type { Drafts } from './timelineLogic'

export interface Edits { timing: Drafts; notes: NotesDraft }
interface History { past: Edits[]; future: Edits[]; gesture: string | null }

const HISTORY_LIMIT = 200
const CLEAN: Edits = { timing: {}, notes: undefined }

const sameTiming = (one: Drafts, other: Drafts): boolean => one === other || JSON.stringify(one) === JSON.stringify(other)
const sameDraft = (one: NotesDraft, other: NotesDraft): boolean => one === other || Boolean(one && other && sameNotes(one, other))

function noteSteps(steps: Edits[], next: Edits): Edits[] {
  if (next.notes === undefined) return []
  return steps.filter((step, index) => !sameDraft(step.notes, (steps[index + 1] ?? next).notes)).map(({ notes }) => ({ timing: next.timing, notes }))
}

export interface EditHistory {
  edits: Edits
  size: { past: number; future: number }
  now: { readonly current: Edits }
  replace: (next: Partial<Edits>) => void
  record: (next: Partial<Edits>, gesture: string | null) => void
  step: (direction: 'undo' | 'redo') => void
}

export function useEditHistory(onChanged: (timingChanged: boolean) => void): EditHistory {
  const [edits, setEdits] = useState(CLEAN)
  const now = useRef(CLEAN)
  const history = useRef<History>({ past: [], future: [], gesture: null })
  const [size, setSize] = useState({ past: 0, future: 0 })
  function show(next: Edits): void {
    const timingChanged = !sameTiming(now.current.timing, next.timing)
    now.current = next; setEdits(next)
    setSize({ past: history.current.past.length, future: history.current.future.length })
    onChanged(timingChanged)
  }
  return {
    edits, size, now,
    replace: (next) => {
      const replaced = { ...now.current, ...next }
      history.current = { past: noteSteps(history.current.past, replaced), future: noteSteps(history.current.future, replaced), gesture: null }
      show(replaced)
    },
    record: (change, gesture) => {
      const previous = now.current
      const next = { ...previous, ...change }
      if (sameTiming(previous.timing, next.timing) && sameDraft(previous.notes, next.notes)) return
      const state = history.current
      const continued = gesture !== null && gesture === state.gesture
      const origin = continued ? state.past.at(-1) : undefined
      const returned = origin !== undefined && sameTiming(origin.timing, next.timing) && sameDraft(origin.notes, next.notes)
      if (returned) state.past = state.past.slice(0, -1)
      else if (!continued) state.past = [...state.past.slice(1 - HISTORY_LIMIT), previous]
      state.future = []; state.gesture = returned ? null : gesture
      show(next)
    },
    step: (direction) => {
      const state = history.current
      const [source, other] = direction === 'undo' ? [state.past, state.future] : [state.future, state.past]
      const target = source.at(-1)
      if (!target) return
      const rest = source.slice(0, -1); const kept = [...other, now.current]
      history.current = { past: direction === 'undo' ? rest : kept, future: direction === 'undo' ? kept : rest, gesture: null }
      show(target)
    }
  }
}
