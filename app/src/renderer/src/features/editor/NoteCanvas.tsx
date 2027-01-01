import { useMemo, useRef } from 'react'
import { subscribeLook } from '@/features/theme/theme'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { VocalNote } from '@/lib/api'
import { noteBars, noteRange, sharpRows, type Box } from './noteLogic'

export function NoteCanvas({ notes, view }: { notes: VocalNote[]; view: [number, number] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const range = useMemo(() => noteRange(notes), [notes])
  useAbortableEffect((signal) => {
    const element = canvas.current
    if (!element || !range) return
    const draw = () => {
      const { width, height } = element.getBoundingClientRect()
      if (!width || !height) return
      const ratio = window.devicePixelRatio || 1
      element.width = Math.ceil(width * ratio); element.height = Math.ceil(height * ratio)
      const context = element.getContext('2d')
      if (!context) return
      const styles = getComputedStyle(element)
      const fill = (color: string, boxes: Box[]) => {
        context.fillStyle = styles.getPropertyValue(color)
        for (const box of boxes) context.fillRect(box.left, box.top, box.width, box.height)
      }
      context.scale(ratio, ratio)
      fill('--color-brand-100', sharpRows(range, width, height))
      fill('--color-brand-400', noteBars(notes, view, range, width, height))
    }
    draw()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(draw)
    observer?.observe(element)
    const unsubscribe = subscribeLook(draw)
    signal.addEventListener('abort', () => { observer?.disconnect(); unsubscribe() })
  }, [notes, view, range])
  return <canvas ref={canvas} data-vocal-notes className="pointer-events-none absolute inset-x-0 top-5 h-[calc(100%-24px)] w-full" aria-hidden="true" />
}
