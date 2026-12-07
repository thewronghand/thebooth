import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { clamp } from './panelLayout'

interface Props {
  /** vertical: 세로 경계(좌우로 끌어 폭 조절), horizontal: 가로 경계(위아래로 끌어 높이 조절). */
  orientation: 'vertical' | 'horizontal'
  label: string
  value: number
  min: number
  max: number
  className?: string
  style?: CSSProperties
  /** 끄는 동안 화면 값(프레임당 한 번 이하). 놓으면 null. */
  onPreview: (value: number | null) => void
  /** 놓을 때·키보드 조작 뒤 저장할 값. */
  onCommit: (value: number) => void
  onReset: () => void
}

/** 끄는 동안 창 전체 커서를 바꾸고 텍스트 선택을 막는다. */
function setDocumentDragging(cursor: 'col-resize' | 'row-resize' | null): void {
  if (typeof document === 'undefined' || !document.body) return
  document.body.style.cursor = cursor ?? ''
  document.body.style.userSelect = cursor ? 'none' : ''
}

type Drag = { pointer: number; start: number; value: number; latest: number; moved: boolean }

/**
 * 패널 크기 경계. 경계 오른쪽(아래쪽) 패널의 크기를 다루므로 왼쪽(위쪽)으로 끌거나
 * ←(↑) 키를 누르면 값이 커진다.
 */
export function PanelSeparator({ orientation, label, value, min, max, className = '', style, onPreview, onCommit, onReset }: Props) {
  const drag = useRef<Drag | null>(null)
  const frame = useRef<number | null>(null)
  const handlers = useLatestRef({ onPreview, onCommit })
  const vertical = orientation === 'vertical'
  const shown = clamp(value, min, max)

  function setBodyDragging(on: boolean): void { setDocumentDragging(on ? (vertical ? 'col-resize' : 'row-resize') : null) }
  function cancelFrame(): void {
    if (frame.current !== null) { window.cancelAnimationFrame(frame.current); frame.current = null }
  }
  useAbortableEffect((signal) => {
    // 끄는 중에 화면에서 사라져도 커서·선택 막기를 남기지 않는다.
    signal.addEventListener('abort', () => {
      if (frame.current !== null) window.cancelAnimationFrame(frame.current)
      if (drag.current) setDocumentDragging(null)
    })
  }, [])

  function down(event: PointerEvent<HTMLDivElement>): void {
    if (drag.current || event.button > 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    drag.current = { pointer: event.pointerId, start: vertical ? event.clientX : event.clientY, value: shown, latest: shown, moved: false }
    setBodyDragging(true)
  }
  function move(event: PointerEvent<HTMLDivElement>): void {
    const state = drag.current
    if (!state || state.pointer !== event.pointerId) return
    // 손떨림(3px 미만)은 끌기로 보지 않는다.
    if (Math.abs((vertical ? event.clientX : event.clientY) - state.start) >= 3) state.moved = true
    state.latest = clamp(state.value - ((vertical ? event.clientX : event.clientY) - state.start), min, max)
    if (frame.current !== null) return
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null
      if (drag.current) handlers.current.onPreview(drag.current.latest)
    })
  }
  function end(event: { pointerId: number }): void {
    const state = drag.current
    if (!state || state.pointer !== event.pointerId) return
    drag.current = null
    cancelFrame(); setBodyDragging(false)
    handlers.current.onPreview(null)
    // 끌지 않았거나 값이 그대로면 저장하지 않는다(창에 맞춰 줄여 보이던 값이 저장값을 덮지 않게).
    if (state.moved && state.latest !== state.value) handlers.current.onCommit(state.latest)
  }
  function key(event: KeyboardEvent<HTMLDivElement>): void {
    const grow = vertical ? 'ArrowLeft' : 'ArrowUp'
    const shrink = vertical ? 'ArrowRight' : 'ArrowDown'
    if (event.key !== grow && event.key !== shrink) return
    event.preventDefault()
    const step = event.shiftKey ? 64 : 16
    const next = clamp(shown + (event.key === grow ? step : -step), min, max)
    // 최대·최소에 묶여 값이 그대로면 저장하지 않는다(창에 맞춰 줄인 값이 저장값을 덮지 않게).
    if (next !== shown) onCommit(next)
  }

  return <div
    role="separator"
    tabIndex={0}
    aria-orientation={orientation}
    aria-label={label}
    aria-valuenow={Math.round(shown)}
    aria-valuemin={Math.round(min)}
    aria-valuemax={Math.round(Math.max(min, max))}
    title="끌어서 크기 조절 · 두 번 눌러 기본값"
    className={`group absolute z-20 touch-none select-none outline-none ${vertical ? 'w-2 cursor-col-resize' : 'h-2 cursor-row-resize'} ${className}`}
    style={style}
    onPointerDown={down}
    onPointerMove={move}
    onPointerUp={end}
    onPointerCancel={end}
    onLostPointerCapture={end}
    onDoubleClick={() => { if (!drag.current) onReset() }}
    onKeyDown={key}
  >
    <div className={`pointer-events-none absolute bg-indigo-500 opacity-0 transition-opacity group-hover:opacity-60 group-focus-visible:opacity-100 ${vertical ? 'inset-y-0 left-1/2 w-0.5 -translate-x-1/2' : 'inset-x-0 top-1/2 h-0.5 -translate-y-1/2'}`} />
  </div>
}
