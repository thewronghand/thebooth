import { useRef, useState, type RefObject } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { keepSyllableZoom, MIN_SYLLABLE_WINDOW, panKeeping, revealRange, syllableCenter, syllableZoomAt, windowAt, zoomAround, type SyllableZoom } from './timelineLogic'

interface Options {
  timeline: [number, number]
  moveTimeline: (view: [number, number]) => void
  block: number | null
  range: [number, number] | null
  duration: number
}

export interface SyllableView {
  barRef: RefObject<HTMLDivElement | null>
  view: [number, number]
  zoomBy: (factor: number) => void
  reveal: (range: [number, number]) => void
  hold: () => void
  release: () => void
}

export function useSyllableView({ timeline, moveTimeline, block, range, duration }: Options): SyllableView {
  const barRef = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<SyllableZoom | null>(null)
  const [held, setHeld] = useState(false)
  if (held && block === null) setHeld(false)
  if (zoom && block !== null && range) {
    const kept = keepSyllableZoom(zoom, timeline, block, range, duration, held)
    if (kept !== zoom) setZoom(kept)
  }
  const view = zoom?.view ?? timeline
  function zoomTo(next: [number, number]): void {
    if (block !== null && range) setZoom(syllableZoomAt(panKeeping(next, 0, range, duration), view, timeline, block))
  }
  const wheel = useLatestRef((event: WheelEvent, rect: DOMRect) => {
    if (!range) return
    event.preventDefault()
    const span = view[1] - view[0]
    if (event.ctrlKey || event.metaKey) {
      const center = view[0] + Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width))) * span
      zoomTo(zoomAround(view, event.deltaY > 0 ? 1.2 : 1 / 1.2, center, duration, MIN_SYLLABLE_WINDOW))
      return
    }
    const delta = (event.deltaX || event.deltaY) / Math.max(1, rect.width) * span
    if (zoom) setZoom({ ...zoom, view: panKeeping(view, delta, range, duration) })
    else moveTimeline(windowAt(view[0] + delta, span, duration))
  })
  useAbortableEffect((signal) => {
    const element = barRef.current
    if (!element || block === null) return
    element.addEventListener('wheel', (event) => wheel.current(event, element.getBoundingClientRect()), { passive: false, signal })
  }, [block, wheel])
  return {
    barRef, view,
    zoomBy: (factor) => {
      if (!range) return
      const center = syllableCenter(view, range)
      const half = (view[1] - view[0]) / 2
      zoomTo(zoomAround([center - half, center + half], factor, center, duration, MIN_SYLLABLE_WINDOW))
    },
    reveal: (target) => {
      const next = revealRange(view, target, duration)
      if (next === view) return
      if (zoom) setZoom({ ...zoom, view: next })
      else moveTimeline(next)
    },
    hold: () => setHeld(true),
    release: () => setHeld(false)
  }
}
