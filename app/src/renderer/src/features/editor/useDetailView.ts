import { useCallback, useState, type RefObject, type SetStateAction } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { Api, TimingBlock, Waveform } from '@/lib/api'
import { timeout } from '@/lib/scheduler'
import { characterRange, windowAt, zoomAround } from './timelineLogic'

export type TimeWindow = [number, number]
export type PointerPosition = { pointerId: number; clientX: number; clientY: number }
export interface DetailView {
  duration: number
  view: TimeWindow
  span: number
  setView: (next: SetStateAction<TimeWindow>) => void
  zoom: (factor: number) => void
  percent: (time: number) => number
}

export function useDetailView(duration: number): DetailView {
  const [view, setViewState] = useState<TimeWindow>(() => windowAt(0, Math.min(duration, 20), duration))
  const setView = useCallback((next: SetStateAction<TimeWindow>) => setViewState(next), [])
  const span = view[1] - view[0]
  return {
    duration, view, span, setView,
    zoom: (factor) => setView(zoomAround(view, factor, (view[0] + view[1]) / 2, duration)),
    percent: (time) => (time - view[0]) / span * 100
  }
}

interface Follow { block: TimingBlock | undefined; selectionVersion: number; reveal: number; position: number; following: boolean }

export function useFollowView({ view, span, duration, setView }: DetailView, { block, selectionVersion, reveal, position, following }: Follow): void {
  const [handledSelection, setHandledSelection] = useState('')
  const [handledReveal, setHandledReveal] = useState(reveal)
  let target = view
  const selectionKey = block ? `${block.index}:${selectionVersion}` : ''
  const selectionRange = block && handledSelection !== selectionKey ? characterRange(block) : null
  if (selectionRange) {
    setHandledSelection(selectionKey)
    if (!(selectionRange[1] >= view[0] && selectionRange[0] <= view[1])) target = windowAt((selectionRange[0] + selectionRange[1] - span) / 2, span, duration)
  }
  const revealing = handledReveal !== reveal
  if (revealing) setHandledReveal(reveal)
  if ((following || revealing) && !(position >= target[0] && position <= target[1])) target = windowAt(position - span * 0.1, span, duration)
  if (!Object.is(target[0], view[0]) || !Object.is(target[1], view[1])) setView(target)
}

export function useDetailTrack(api: Api, songId: string, track: RefObject<HTMLDivElement | null>, { view, span, duration, setView }: DetailView) {
  const [width, setWidth] = useState(800)
  const [detail, setDetail] = useState<Waveform | null>(null)
  const [waveError, setWaveError] = useState<string | null>(null)
  useAbortableEffect((signal) => {
    const element = track.current
    if (!element) return
    const measure = () => setWidth(Math.max(1, Math.round(element.getBoundingClientRect().width)))
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(element)
    signal.addEventListener('abort', () => observer?.disconnect())
  }, [track])
  useAbortableEffect((signal) => {
    timeout(() => {
      void api.getWaveformRange(songId, view[0], view[1], Math.min(10000, Math.max(1, width))).then((result) => {
        if (!signal.aborted) { setDetail(result); setWaveError(null) }
      }).catch(() => { if (!signal.aborted) { setDetail(null); setWaveError('상세 파형을 불러오지 못했습니다.') } })
    }, 150, signal)
  }, [api, songId, view, width])
  useAbortableEffect((signal) => {
    const element = track.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      if (event.ctrlKey || event.metaKey) {
        const rect = element.getBoundingClientRect()
        const center = view[0] + Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width))) * span
        setView(zoomAround(view, event.deltaY > 0 ? 1.2 : 1 / 1.2, center, duration))
      } else setView(windowAt(view[0] + (event.deltaX || event.deltaY) / Math.max(1, width) * span, span, duration))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    signal.addEventListener('abort', () => element.removeEventListener('wheel', wheel))
  }, [track, duration, span, view, width, setView])
  return { width, wave: detail, error: waveError }
}
