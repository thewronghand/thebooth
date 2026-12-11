import { Tooltip } from '@thewrong/ui'
import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { nextFrame } from '@/lib/scheduler'
import { clamp } from './panelLayout'

interface Props {
  orientation: 'vertical' | 'horizontal'
  label: string
  value: number
  min: number
  max: number
  className?: string
  style?: CSSProperties
  onPreview: (value: number | null) => void
  onCommit: (value: number) => void
  onReset: () => void
}

function setDocumentDragging(cursor: 'col-resize' | 'row-resize' | null): void {
  if (typeof document === 'undefined' || !document.body) return
  document.body.style.cursor = cursor ?? ''
  document.body.style.userSelect = cursor ? 'none' : ''
}

type Drag = { pointer: number; start: number; value: number; latest: number; moved: boolean }
const DRAG_THRESHOLD_PX = 3

export function PanelSeparator({ orientation, label, value, min, max, className = '', style, onPreview, onCommit, onReset }: Props) {
  const drag = useRef<Drag | null>(null)
  const [dragging, setDragging] = useState(false)
  const frame = useRef<(() => void) | null>(null)
  const handlers = useLatestRef({ onPreview, onCommit })
  const vertical = orientation === 'vertical'
  const shown = clamp(value, min, max)

  function showDragging(on: boolean): void { setDragging(on); setDocumentDragging(on ? (vertical ? 'col-resize' : 'row-resize') : null) }
  function cancelFrame(): void {
    frame.current?.(); frame.current = null
  }
  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => {
      frame.current?.()
      if (drag.current) setDocumentDragging(null)
    })
  }, [])

  function down(event: PointerEvent<HTMLDivElement>): void {
    if (drag.current || event.button > 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    drag.current = { pointer: event.pointerId, start: vertical ? event.clientX : event.clientY, value: shown, latest: shown, moved: false }
    showDragging(true)
  }
  function move(event: PointerEvent<HTMLDivElement>): void {
    const state = drag.current
    if (!state || state.pointer !== event.pointerId) return
    if (Math.abs((vertical ? event.clientX : event.clientY) - state.start) >= DRAG_THRESHOLD_PX) state.moved = true
    state.latest = clamp(state.value - ((vertical ? event.clientX : event.clientY) - state.start), min, max)
    if (frame.current !== null) return
    frame.current = nextFrame(() => {
      frame.current = null
      if (drag.current) handlers.current.onPreview(drag.current.latest)
    })
  }
  function end(event: { pointerId: number }): void {
    const state = drag.current
    if (!state || state.pointer !== event.pointerId) return
    drag.current = null
    cancelFrame(); showDragging(false)
    handlers.current.onPreview(null)
    if (state.moved && state.latest !== state.value) handlers.current.onCommit(state.latest)
  }
  function key(event: KeyboardEvent<HTMLDivElement>): void {
    const grow = vertical ? 'ArrowLeft' : 'ArrowUp'
    const shrink = vertical ? 'ArrowRight' : 'ArrowDown'
    if (event.key !== grow && event.key !== shrink) return
    event.preventDefault()
    const step = event.shiftKey ? 64 : 16
    const next = clamp(shown + (event.key === grow ? step : -step), min, max)
    if (next !== shown) onCommit(next)
  }

  return <div className={`absolute z-20 grid ${vertical ? 'w-2' : 'h-2'} ${className}`} style={style}>
    <Tooltip content={dragging ? null : '끌어서 크기 조절 · 두 번 눌러 기본값'} position={vertical ? 'left' : 'top'} delayMs={500}>
      <div
        role="separator"
        tabIndex={0}
        aria-orientation={orientation}
        aria-label={label}
        aria-valuenow={Math.round(shown)}
        aria-valuemin={Math.round(min)}
        aria-valuemax={Math.round(Math.max(min, max))}
        className={`group relative flex-1 touch-none select-none outline-none ${vertical ? 'cursor-col-resize' : 'cursor-row-resize'}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onDoubleClick={() => { if (!drag.current) onReset() }}
        onKeyDown={key}
      >
        <div className={`pointer-events-none absolute bg-brand-500 opacity-0 transition-opacity group-hover:opacity-60 group-focus-visible:opacity-100 ${vertical ? 'inset-y-0 left-1/2 w-0.5 -translate-x-1/2' : 'inset-x-0 top-1/2 h-0.5 -translate-y-1/2'}`} />
      </div>
    </Tooltip>
  </div>
}
