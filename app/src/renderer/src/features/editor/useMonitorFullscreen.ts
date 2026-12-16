import { useRef, useState, type RefObject } from 'react'
import { useEventListener } from '@/hooks/useEventListener'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'

const FAILED = '전체 화면으로 바꾸지 못했습니다.'

export function useMonitorFullscreen(frame: RefObject<HTMLElement | null> | null): { fullscreen: boolean; error: string | null; toggle: () => void } {
  const [fullscreen, setFullscreen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(false)
  const owned = useRef(false)
  function exit(): void {
    owned.current = false
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
  }
  useAbortableEffect((signal) => {
    mounted.current = true
    signal.addEventListener('abort', () => { mounted.current = false; if (owned.current) exit() })
  }, [])
  useEventListener(document, 'fullscreenchange', () => {
    if (document.fullscreenElement) return
    owned.current = false
    setFullscreen(false)
  })
  useEventListener<KeyboardEvent>(document, 'keydown', (event) => {
    if (!frame || !fullscreen || event.key !== 'Tab') return
    event.preventDefault()
    const items = Array.from(frame.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])
    const index = items.indexOf(document.activeElement as HTMLElement)
    items.at(index < 0 ? 0 : (index + (event.shiftKey ? -1 : 1)) % items.length)?.focus()
  })
  function toggle(): void {
    setError(null)
    if (fullscreen) { exit(); return }
    owned.current = true
    void document.documentElement.requestFullscreen().then(() => {
      if (!mounted.current || !owned.current) { exit(); return }
      setFullscreen(true)
    }).catch(() => {
      owned.current = false
      if (mounted.current) setError(FAILED)
    })
  }
  return { fullscreen, error, toggle }
}
