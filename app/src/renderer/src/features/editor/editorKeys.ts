import type { RefObject } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'

const MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent)
export const EDITOR_KEYS = {
  undo: MAC ? { keys: 'Meta+Z', label: '⌘Z' } : { keys: 'Control+Z', label: 'Ctrl+Z' },
  redo: MAC ? { keys: 'Meta+Shift+Z', label: '⇧⌘Z' } : { keys: 'Control+Y Control+Shift+Z', label: 'Ctrl+Y' },
  save: MAC ? { keys: 'Meta+S', label: '⌘S' } : { keys: 'Control+S', label: 'Ctrl+S' }
} as const

export function historyKey(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>, mac: boolean): 'undo' | 'redo' | null {
  if (event.altKey || !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return null
  const key = event.key.toLowerCase()
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo'
  return !mac && key === 'y' && !event.shiftKey ? 'redo' : null
}
export function typingTarget(target: EventTarget | null): boolean {
  const element = target as { tagName?: unknown; isContentEditable?: unknown } | null
  return Boolean(element && (element.isContentEditable === true || (typeof element.tagName === 'string' && ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName))))
}

function closest(target: EventTarget | null, selector: string): unknown {
  const element = target as { closest?: (selector: string) => unknown } | null
  return typeof element?.closest === 'function' ? element.closest(selector) : null
}
export function cycleTab(event: Pick<KeyboardEvent, 'shiftKey' | 'preventDefault'>, root: HTMLElement): void {
  const items = Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled, [type="radio"]:not(:checked)), select:not(:disabled), [tabindex="0"]')).filter((item) => !item.closest('[hidden]') && item.getClientRects().length > 0)
  if (!items.length) { event.preventDefault(); root.focus(); return }
  const current = items.indexOf(document.activeElement as HTMLElement)
  if (event.shiftKey && current <= 0) { event.preventDefault(); items[items.length - 1].focus() }
  else if (!event.shiftKey && (current < 0 || current === items.length - 1)) { event.preventDefault(); items[0].focus() }
}
export function inListbox(target: EventTarget | null): boolean { return Boolean(closest(target, '[role="listbox"]')) }
export function inMenu(target: EventTarget | null): boolean { return Boolean(closest(target, '[role="menu"], [aria-haspopup="menu"][aria-expanded="true"]')) }

interface HistoryKeys { asking: () => boolean; step: (direction: 'undo' | 'redo') => void }

export function useHistoryKeys(enabled: boolean, latest: { readonly current: HistoryKeys }, drawerRef: RefObject<HTMLElement | null>): void {
  useAbortableEffect((signal) => {
    if (!enabled) return
    const keydown = (event: KeyboardEvent) => {
      const action = historyKey(event, MAC)
      if (!action || typingTarget(event.target) || latest.current.asking()) return
      const dialog = closest(event.target, '[role="dialog"]')
      if (dialog && dialog !== drawerRef.current) return
      event.preventDefault()
      latest.current.step(action)
    }
    window.addEventListener('keydown', keydown)
    signal.addEventListener('abort', () => window.removeEventListener('keydown', keydown))
  }, [enabled, latest, drawerRef])
}
