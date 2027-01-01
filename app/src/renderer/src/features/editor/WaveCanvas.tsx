import { useRef } from 'react'
import { subscribeLook } from '@/features/theme/theme'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { Waveform } from '@/lib/api'

export function WaveCanvas({ wave, height }: { wave: Waveform | null; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useAbortableEffect((signal) => {
    const element = canvas.current
    if (!element || !wave) return
    const draw = () => {
      const rect = element.getBoundingClientRect()
      if (!rect.width) return
      const ratio = window.devicePixelRatio || 1
      element.width = Math.ceil(rect.width * ratio); element.height = Math.ceil(height * ratio)
      const context = element.getContext('2d')
      if (!context) return
      context.clearRect(0, 0, element.width, element.height)
      context.strokeStyle = getComputedStyle(element).getPropertyValue('--color-waveform'); context.lineWidth = ratio
      context.beginPath()
      wave.values.forEach(([low, high], index) => {
        const x = index / Math.max(1, wave.points - 1) * element.width
        context.moveTo(x, (1 - high) * element.height / 2)
        context.lineTo(x, (1 - low) * element.height / 2)
      })
      context.stroke()
    }
    draw()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(draw)
    observer?.observe(element)
    const unsubscribe = subscribeLook(draw)
    signal.addEventListener('abort', () => { observer?.disconnect(); unsubscribe() })
  }, [wave, height])
  return <canvas ref={canvas} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" />
}
