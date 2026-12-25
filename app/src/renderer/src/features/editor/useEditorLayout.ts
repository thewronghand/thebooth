import { useCallback, useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { Waveform } from '@/lib/api'
import { viewHeight, watchViewHeight } from '@/lib/viewHeight'
import { clamp, INSPECTOR_DEFAULT, INSPECTOR_MIN, inspectorMax, layoutStorage, MONITOR_RESERVE, readLayout, timelineDefault, timelineMax, timelineMin, writeLayout, type PanelLayout } from './panelLayout'
import { useWindowShape } from './useWindowShape'

export function useEditorLayout() {
  const { narrow, shortHeight } = useWindowShape()
  const [monitorFits, setMonitorFits] = useState(() => typeof window === 'undefined' || viewHeight() >= 640)
  const [layout, setLayout] = useState<PanelLayout>(() => readLayout(layoutStorage()))
  const [inspectorDrag, setInspectorDrag] = useState<number | null>(null)
  const [timelineDrag, setTimelineDrag] = useState<number | null>(null)
  const [timelineRoom, setTimelineRoom] = useState<number | null>(null)
  const headerRef = useRef<HTMLElement>(null)
  const controlsRef = useRef<HTMLDivElement>(null)
  const mixerRef = useRef<HTMLDivElement>(null)
  const timelineRef = useRef<HTMLDivElement>(null)
  const windowWidth = typeof window !== 'undefined' && typeof window.innerWidth === 'number' ? window.innerWidth : 1280
  const windowHeight = typeof window !== 'undefined' && typeof window.innerHeight === 'number' ? viewHeight() : 800
  const inspectorLimit = inspectorMax(windowWidth)
  const inspectorWidth = clamp(inspectorDrag ?? layout.inspectorWidth ?? INSPECTOR_DEFAULT, INSPECTOR_MIN, inspectorLimit)
  const detailMin = timelineMin(shortHeight)
  const detailMax = timelineRoom ?? timelineMax(windowHeight, 0, shortHeight)
  const detailChosen = timelineDrag ?? layout.timelineHeight
  const detailHeight = detailChosen === undefined ? undefined : clamp(detailChosen, detailMin, detailMax)
  function save(patch: PanelLayout): void {
    const next: PanelLayout = { ...layout, ...patch }
    if (next.inspectorWidth === undefined) delete next.inspectorWidth
    if (next.timelineHeight === undefined) delete next.timelineHeight
    setLayout(next); writeLayout(layoutStorage(), next)
  }
  const fit = useCallback((fits: boolean, room: number) => { setMonitorFits(fits); setTimelineRoom(room) }, [])
  return {
    narrow, shortHeight, monitorFits, drawerMode: narrow || !monitorFits, snap: layout.snap ?? true, setSnap: (snap: boolean) => save({ snap }),
    inspector: {
      width: inspectorWidth, max: inspectorLimit, preview: setInspectorDrag,
      commit: (value: number) => save({ inspectorWidth: value }),
      reset: () => { setInspectorDrag(null); save({ inspectorWidth: undefined }) }
    },
    timeline: {
      height: detailHeight, shown: detailHeight ?? timelineDefault(windowHeight, shortHeight), min: detailMin, max: detailMax, preview: setTimelineDrag,
      commit: (value: number) => save({ timelineHeight: value }),
      reset: () => { setTimelineDrag(null); save({ timelineHeight: undefined }) }
    },
    headerRef, controlsRef, mixerRef, timelineRef, fit
  }
}

export type EditorLayout = ReturnType<typeof useEditorLayout>

export function useMonitorFit({ narrow, shortHeight, inspector: { width: inspectorWidth }, headerRef, controlsRef, mixerRef, timelineRef, fit }: EditorLayout, waveform: Waveform | null): void {
  useAbortableEffect((signal) => {
    const header = headerRef.current; const controls = controlsRef.current; const timeline = timelineRef.current; const mixerElement = mixerRef.current
    if (!header || !controls || !timeline || !mixerElement) return
    const measure = () => {
      if (!narrow) mixerElement.style.width = `${window.innerWidth - inspectorWidth}px`
      const mixerHeight = mixerElement.getBoundingClientRect().height
      mixerElement.style.width = ''
      const detail = timeline.querySelector<HTMLElement>('[data-detail-size]')
      const overhead = timeline.getBoundingClientRect().height - (detail?.getBoundingClientRect().height ?? 0)
      const other = header.getBoundingClientRect().height + controls.getBoundingClientRect().height + mixerHeight + overhead
      fit(viewHeight() >= other + timelineMin(shortHeight) + MONITOR_RESERVE, timelineMax(viewHeight(), other, shortHeight))
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(header); observer?.observe(controls); observer?.observe(timeline); observer?.observe(mixerElement)
    const contents = typeof MutationObserver === 'undefined' ? null : new MutationObserver(measure)
    contents?.observe(mixerElement, { childList: true, characterData: true, subtree: true })
    const stopWatching = watchViewHeight(measure)
    signal.addEventListener('abort', () => { observer?.disconnect(); contents?.disconnect(); stopWatching() })
  }, [waveform, shortHeight, narrow, inspectorWidth, headerRef, controlsRef, mixerRef, timelineRef, fit])
}
