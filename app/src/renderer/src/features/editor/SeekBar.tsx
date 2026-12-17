import { Slider } from '@thewrong/ui'
import { useRef, type KeyboardEvent } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { SEEK_STEP } from './playbackKeys'
import { formatTime } from './timeFormat'

interface Props {
  position: number
  duration: number
  origin?: number
  disabled?: boolean
  label?: string
  onBegin: () => void
  onMove: (time: number) => void
  onEnd: (time: number) => void
}

const SEEK_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'])

export function SeekBar({ position, duration, origin = 0, disabled = false, label = '재생 위치', onBegin, onMove, onEnd }: Props) {
  const active = useRef<'pointer' | 'key' | null>(null)
  const latest = useRef(position)
  const release = useRef<(() => void) | null>(null)
  const handlers = useLatestRef({ onBegin, onMove, onEnd })
  const off = disabled || duration <= 0

  useAbortableEffect((signal) => { signal.addEventListener('abort', () => release.current?.()) }, [])

  function begin(kind: 'pointer' | 'key'): void {
    if (active.current) return
    active.current = kind
    latest.current = position
    handlers.current.onBegin()
  }
  function finish(): void {
    if (!active.current) return
    active.current = null
    release.current?.()
    handlers.current.onEnd(latest.current)
  }
  function move(time: number): void {
    latest.current = Math.max(0, Math.min(duration, time))
    handlers.current.onMove(latest.current)
  }
  function pointerDown(): void {
    if (off) return
    if (active.current) finish()
    begin('pointer')
    const end = () => finish()
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    window.addEventListener('blur', end)
    release.current = () => {
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('blur', end)
      release.current = null
    }
  }
  function keyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (off || !SEEK_KEYS.has(event.key)) return
    event.preventDefault()
    if (active.current === 'pointer') return
    begin('key')
    const step = event.shiftKey ? 1 : SEEK_STEP
    const base = latest.current
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? duration : base + (event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -step : step)
    move(next)
  }
  function keyUp(event: KeyboardEvent<HTMLInputElement>): void {
    if (active.current === 'key' && SEEK_KEYS.has(event.key)) finish()
  }

  return <Slider
    aria-label={label}
    className="min-w-32 flex-1"
    min={0}
    max={Math.max(0, duration)}
    step={0.01}
    value={Math.min(position, Math.max(0, duration))}
    disabled={off}
    valueTooltip
    formatValue={(value) => formatTime(value + origin)}
    onValueChange={(value) => { if (!off) move(value) }}
    onPointerDown={pointerDown}
    onKeyDown={keyDown}
    onKeyUp={keyUp}
    onBlur={() => { if (active.current === 'key') finish() }}
  />
}
