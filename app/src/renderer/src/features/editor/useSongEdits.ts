import { useCallback, useMemo, useRef, useState } from 'react'
import { hasAlignedLyrics, isMaking } from '@/features/songs/songLogic'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { ApiError, errorMessage, type Api, type Song, type TimingBlock, type TimingProblem, type VocalNote } from '@/lib/api'
import { editedBlocks } from './editedBlocks'
import { notesDraft } from './pitchLogic'
import { draftUpdates } from './timelineLogic'
import { useEditHistory } from './useEditHistory'
import { useSongNotes } from './useSongNotes'

const NO_ROWS: TimingBlock[] = []
interface Options {
  busy: boolean
  visible: boolean
  reloadKey: string | null
  initialIndex: number | null
  notifyUnsaved: () => void
  onChanged: () => void
}

export function useSongEdits(api: Api, song: Song, { busy, visible, reloadKey, initialIndex, notifyUnsaved, onChanged }: Options) {
  const [rows, setRows] = useState<TimingBlock[]>([])
  const [selected, setSelected] = useState<number | null>(initialIndex)
  const [selectionVersion, setSelectionVersion] = useState(0)
  const [problems, setProblems] = useState<TimingProblem[]>([])
  const history = useEditHistory((timingChanged) => { if (timingChanged) setProblems([]); notifyUnsaved() })
  const { edits } = history
  const drafts = edits.timing
  const songNotes = useSongNotes(api, song.id, song.status.notes, isMaking(song) || song.status.separation !== 'ready')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [timingLoad, setTimingLoad] = useState<{ key: string; api: Api; status: 'ready' | 'error' } | null>(null)
  const saveRequest = useRef(false)
  const pitchHeld = useRef(false)
  const timingSequenceRef = useRef(0)
  const timingKey = JSON.stringify([song.id, song.lyrics_revision, song.status.alignment, reloadKey])
  const timingStatus: 'ready' | 'error' | 'loading' = timingLoad?.key === timingKey && timingLoad.api === api ? timingLoad.status : 'loading'
  const aligned = hasAlignedLyrics(song)
  const view = editedBlocks(aligned && timingStatus === 'ready' ? rows : NO_ROWS, drafts, problems, selected)
  const lines = useMemo(() => aligned ? rows.map((row) => drafts[row.index] ?? row).flatMap(({ chars, text }) => chars.length ? [{ start: chars[0].start, text }] : []) : [], [aligned, rows, drafts])
  const dirtyCount = Object.keys(drafts).length
  const notesDirty = edits.notes !== undefined
  const dirty = dirtyCount > 0 || notesDirty
  const dirtyWhat = [dirtyCount > 0 && '타이밍', notesDirty && '음정'].filter(Boolean).join('과 ')
  const receiveTiming = useCallback((blocks: TimingBlock[]) => {
    setRows(blocks)
    setSelected((previous) => previous !== null && blocks.some((row) => row.index === previous) ? previous : blocks[0]?.index ?? null)
    setTimingLoad({ key: timingKey, api, status: 'ready' })
    setError(null)
  }, [api, timingKey])
  const failTiming = useCallback((message: string) => { setTimingLoad({ key: timingKey, api, status: 'error' }); setError(message) }, [api, timingKey])
  const report = useCallback((message: string | null) => setError(message), [])

  function step(direction: 'undo' | 'redo'): void { if (!saveRequest.current && !pitchHeld.current) history.step(direction) }
  function update(change: TimingBlock | TimingBlock[], gesture?: string): void {
    if (saveRequest.current) return
    const next = { ...history.now.current.timing }
    for (const item of Array.isArray(change) ? change : [change]) {
      const original = rows.find((row) => row.index === item.index)
      if (!original) continue
      if (JSON.stringify(original) === JSON.stringify(item)) delete next[item.index]
      else next[item.index] = item
    }
    history.record({ timing: next }, gesture ?? null)
  }
  function resetBlock(): void {
    const { block } = view
    if (!block || saveRequest.current) return
    const next = { ...history.now.current.timing }
    if (block.index in next) delete next[block.index]
    else if (block.modified) next[block.index] = null
    history.record({ timing: next }, null)
  }
  function changeNotes(next: VocalNote[] | null, gesture?: string): void {
    if (saveRequest.current || busy || !songNotes.value) return
    history.record({ notes: notesDraft(next, songNotes.value) }, gesture ?? null)
  }
  async function save(): Promise<boolean> {
    const { timing, notes } = history.now.current
    const timingEdited = Object.keys(timing).length > 0
    if ((!timingEdited && notes === undefined) || pending || busy || !visible || saveRequest.current) return false
    saveRequest.current = true
    timingSequenceRef.current += 1
    setPending(true); setError(null)
    let changed = false
    try {
      if (timingEdited) {
        const result = await api.saveTimingBlocks(song.id, draftUpdates(timing))
        changed = true
        timingSequenceRef.current += 1
        setTimingLoad({ key: timingKey, api, status: 'ready' })
        setRows(result.blocks); history.replace({ timing: {} }); setProblems(result.problems)
      }
    } catch (reason) {
      setProblems(reason instanceof ApiError ? reason.problems : [])
      return finishSave(errorMessage(reason, '타이밍을 저장하지 못했습니다.'), changed)
    }
    try {
      if (notes !== undefined) {
        songNotes.receive(await api.saveNotes(song.id, notes))
        changed = true
        history.replace({ notes: undefined })
      }
    } catch (reason) { return finishSave(errorMessage(reason, '음정을 저장하지 못했습니다.'), changed) }
    return finishSave(null, changed)
  }
  function finishSave(failure: string | null, changed: boolean): boolean {
    saveRequest.current = false; setPending(false); setError(failure)
    if (changed) onChanged()
    return failure === null
  }
  function editsUnsaved(): boolean {
    const { timing, notes } = history.now.current
    return Object.keys(timing).length > 0 || notes !== undefined
  }
  return {
    ...view, rows, lines, drafts, edits, selected, selectionVersion, problems, history, songNotes, pending, error, timingKey, timingStatus, timingSequenceRef,
    dirtyCount, notesDirty, dirty, dirtyWhat, receiveTiming, failTiming, report, step, update, resetBlock, changeNotes, save,
    unsaved: editsUnsaved,
    saving: () => saveRequest.current,
    holdPitch: (held: boolean) => { pitchHeld.current = held },
    select: (index: number, reveal: boolean) => { setSelected(index); if (reveal) setSelectionVersion((previous) => previous + 1) },
    discard: () => { history.replace({ timing: {}, notes: undefined }); setProblems([]) },
    dropTiming: () => { history.replace({ timing: {} }); setProblems([]) }
  }
}

export type SongEdits = ReturnType<typeof useSongEdits>

export function useTimingLoad(api: Api, song: Song, { timingKey, timingSequenceRef, receiveTiming, failTiming }: SongEdits): void {
  const making = isMaking(song)
  useAbortableEffect((signal) => {
    const sequence = ++timingSequenceRef.current
    if (making || !song.has_lyrics || song.status.alignment !== 'ready') return
    void api.getEditorTiming(song.id).then((result) => {
      if (timingSequenceRef.current !== sequence) return
      receiveTiming(result.blocks)
    }).catch((reason: unknown) => { if (timingSequenceRef.current === sequence) failTiming(errorMessage(reason, '타이밍을 불러오지 못했습니다.')) })
    signal.addEventListener('abort', () => { if (timingSequenceRef.current === sequence) timingSequenceRef.current += 1 })
  }, [api, song.id, song.has_lyrics, song.status.alignment, making, timingKey, timingSequenceRef, receiveTiming, failTiming])
}
