import { useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type Api, type FlattenStrength, type TimingBlock } from '@/lib/api'
import { typingTarget } from './editorKeys'
import { flattenLyrics, flattenRanges, sameTarget, type AppliedFlatten } from './flattenLogic'
import type { PitchEditor } from './usePitchEditor'

const PENDING = '평탄화하는 중입니다.'

interface Options { api: Api; songId: string; blocks: TimingBlock[]; lock: string | null; shown: boolean }
export interface PitchFlatten { lock: string | null; run: (strength: FlattenStrength) => Promise<void> }

export function usePitchFlatten(editor: PitchEditor, { api, songId, blocks, lock, shown }: Options): PitchFlatten {
  const latest = useLatestRef({ editor, blocks })
  const request = useRef<AbortController | null>(null)
  const applied = useRef<AppliedFlatten | null>(null)
  const [pending, setPending] = useState(false)
  const { editable } = editor.source
  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => {
      request.current?.abort()
      request.current = null
      setPending(false)
    })
  }, [api, songId, editable, lock, shown])

  function now() {
    const { editor: { source: { notes }, picked, marquee, held }, blocks: shownBlocks } = latest.current
    return { target: { notes, picked }, lyrics: flattenLyrics(shownBlocks), busy: marquee !== null || held() }
  }
  async function run(strength: FlattenStrength): Promise<void> {
    const { target, lyrics, busy } = now()
    if (!editable || lock !== null || busy || request.current) return
    const controller = new AbortController()
    const ranges = flattenRanges(target, applied.current)
    const unchanged = () => {
      const current = now()
      return !controller.signal.aborted && !current.busy && sameTarget(target, current.target) && JSON.stringify(lyrics) === JSON.stringify(current.lyrics)
    }
    request.current = controller
    setPending(true)
    editor.source.onReport(null)
    try {
      const flattened = await api.flattenNotes(songId, { notes: target.notes, ranges, strength, lyrics }, controller.signal)
      if (!unchanged()) return
      applied.current = { ...flattened, ranges }
      const { editor: current } = latest.current
      current.apply(flattened)
      if (typingTarget(document.activeElement)) current.takeFocus()
    } catch (reason) {
      if (!unchanged()) return
      const { editor: current } = latest.current
      current.source.onReport(errorMessage(reason, '음정을 평탄화하지 못했습니다.'))
      if (document.activeElement === document.body) current.requestFocus('roll')
    } finally {
      if (request.current === controller) {
        request.current = null
        setPending(false)
      }
    }
  }
  return { lock: pending ? PENDING : lock, run }
}
