import { Slider } from '@thewrong/ui'
import { useRef, type KeyboardEvent } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { formatTime } from './timeFormat'

interface Props {
  position: number
  duration: number
  disabled?: boolean
  /** 접근 가능한 이름. 한 화면에 탐색 바가 여럿이면 구분되게 준다. */
  label?: string
  onBegin: () => void
  onMove: (time: number) => void
  onEnd: (time: number) => void
}

const SEEK_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'])

/** 곡 전체 탐색 바. 끄는 동안(포인터·키를 누르고 있는 동안)은 onMove만, 놓을 때 onEnd를 부른다. */
export function SeekBar({ position, duration, disabled = false, label = '재생 위치', onBegin, onMove, onEnd }: Props) {
  const active = useRef<'pointer' | 'key' | null>(null)
  const latest = useRef(position)
  const release = useRef<(() => void) | null>(null)
  // 창 리스너는 누른 순간의 렌더에서 만들어지므로 콜백은 항상 최신 것을 부른다.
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
    // 앞선 끌기의 놓기를 받지 못했으면(창 포커스 잃음 등) 그 끌기를 먼저 끝낸다.
    if (active.current) finish()
    begin('pointer')
    // 네이티브 범위 입력은 창 밖에서 놓아도 끝나야 하므로 창에서 받는다. 창이 포커스를 잃어도 끝낸다.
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
    // 키를 누르고 있는 동안은 끌기와 같이 소리를 멈추고, 키를 놓을 때 이어 재생한다.
    begin('key')
    const step = event.shiftKey ? 1 : 5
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
    formatValue={(value) => `${formatTime(value)} / ${formatTime(duration)}`}
    onValueChange={(value) => { if (!off) move(value) }}
    onPointerDown={pointerDown}
    onKeyDown={keyDown}
    onKeyUp={keyUp}
    onBlur={() => { if (active.current === 'key') finish() }}
  />
}
